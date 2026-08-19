#!/usr/bin/env python3
"""Merges native-templates/AndroidManifest.additions.xml into the generated
AndroidManifest.xml.

The generated native project is not checked in (see docs/NATIVE_SETUP.md), so
CI and a fresh clone both have to apply the additions to a freshly generated
manifest. Doing that by hand is what the docs describe; this script is the
same edit, done deterministically.

Running it twice changes nothing: elements are matched on tag plus
android:name, so an addition that is already present is skipped.
"""
import sys
import xml.etree.ElementTree as ET

ANDROID = 'http://schemas.android.com/apk/res/android'
TOOLS = 'http://schemas.android.com/tools'
NAME = f'{{{ANDROID}}}name'

ET.register_namespace('android', ANDROID)
ET.register_namespace('tools', TOOLS)


def key(el):
    """Identity of an element: its tag plus android:name when it has one."""
    return (el.tag, el.get(NAME))


def merge_children(target, source, before=None):
    """Appends missing children, or inserts them ahead of `before`."""
    existing = {key(child) for child in target}
    for child in source:
        if key(child) in existing:
            continue
        if before is None:
            target.append(child)
        else:
            target.insert(list(target).index(before), child)
        existing.add(key(child))


def main(manifest_path, additions_path):
    target_tree = ET.parse(manifest_path)
    target = target_tree.getroot()
    source = ET.parse(additions_path).getroot()

    target_app = target.find('application')
    source_app = source.find('application')
    if target_app is None:
        sys.exit(f'{manifest_path}: no <application> element')

    # Permissions belong ahead of <application>, the way the docs show them.
    merge_children(target, [el for el in source if el.tag != 'application'], before=target_app)

    if source_app is not None:
        target_app.attrib.update(source_app.attrib)
        merge_children(target_app, list(source_app))

    ET.indent(target_tree, space='    ')
    target_tree.write(manifest_path, encoding='utf-8', xml_declaration=True)
    print(f'merged {additions_path} -> {manifest_path}')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: merge-manifest.py <AndroidManifest.xml> <additions.xml>')
    main(sys.argv[1], sys.argv[2])
