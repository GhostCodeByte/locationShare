import React, { useEffect } from 'react';
import { ActivityIndicator, StatusBar, Text, View } from 'react-native';
import { NavigationContainer, DarkTheme, DefaultTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useStore } from '../state/store';
import { useTheme } from './theme';
import { MapScreen } from '../screens/MapScreen';
import { HistoryScreen } from '../screens/HistoryScreen';
import { CirclesScreen } from '../screens/CirclesScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { ServerSetupScreen } from '../screens/ServerSetupScreen';
import { PairingScreen } from '../screens/PairingScreen';
import { Body, Button, Card, Screen, Title } from '../components/ui';
import { requestBackgroundPermission, requestForegroundPermission, requestNotificationPermission } from '../location/permissions';

const Tab = createBottomTabNavigator();

export default function App() {
  const ready = useStore((s) => s.ready);
  const init = useStore((s) => s.init);
  const settings = useStore((s) => s.settings);
  const t = useTheme();

  useEffect(() => {
    void init();
  }, [init]);

  const navTheme = t.dark
    ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: t.bg, card: t.card, border: t.border, text: t.text, primary: t.accent } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: t.bg, card: t.card, border: t.border, text: t.text, primary: t.accent } };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle={t.dark ? 'light-content' : 'dark-content'} backgroundColor={t.bg} />
      {!ready ? (
        <Splash />
      ) : !settings.server.baseUrl ? (
        <Onboarding step="server" />
      ) : !settings.partnerDeviceId ? (
        <Onboarding step="pairing" />
      ) : (
        <NavigationContainer theme={navTheme}>
          <Tab.Navigator
            screenOptions={{
              headerShown: false,
              tabBarActiveTintColor: t.accent,
              tabBarInactiveTintColor: t.textMuted,
              tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border },
            }}
          >
            <Tab.Screen name="Map" component={MapScreen} options={{ tabBarIcon: icon('◉') }} />
            <Tab.Screen name="History" component={HistoryScreen} options={{ headerShown: true, tabBarIcon: icon('≡') }} />
            <Tab.Screen name="Circles" component={CirclesScreen} options={{ headerShown: true, tabBarIcon: icon('○') }} />
            <Tab.Screen name="Settings" component={SettingsScreen} options={{ headerShown: true, tabBarIcon: icon('⚙') }} />
          </Tab.Navigator>
        </NavigationContainer>
      )}
    </SafeAreaProvider>
  );
}

const icon = (glyph: string) =>
  function TabIcon({ color }: { color: string }) {
    return <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;
  };

function Splash() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <ActivityIndicator color={t.accent} />
      <Text style={{ color: t.textMuted }}>Loading keys…</Text>
    </View>
  );
}

/**
 * Two mandatory steps before the app is usable: point it at your own relay,
 * then pair with exactly one other device.
 */
function Onboarding({ step }: { step: 'server' | 'pairing' }) {
  const [permissionsAsked, setPermissionsAsked] = React.useState(false);

  const intro =
    step === 'server' ? (
      <Card>
        <Title>Welcome</Title>
        <Body>
          LocationShare shares your location end-to-end encrypted with exactly one other person. There are no
          accounts and no cloud, only your own server.
        </Body>
        {!permissionsAsked && (
          <Button
            title="Grant permissions"
            variant="secondary"
            onPress={() => {
              void (async () => {
                await requestForegroundPermission();
                await requestNotificationPermission();
                await requestBackgroundPermission();
                setPermissionsAsked(true);
              })();
            }}
          />
        )}
      </Card>
    ) : (
      <Card>
        <Title>Pair a device</Title>
        <Body>
          Both phones connect to the same server, exchange their device IDs, and then confirm the same safety
          number.
        </Body>
      </Card>
    );

  return step === 'server' ? <ServerSetupScreen intro={intro} /> : <PairingScreen intro={intro} />;
}
