/**
 * DMK Mart B2B — customer app root.
 *
 * Flow: 4-second blinking-logo intro → boot → Login → (forced ChangePassword)
 * → WarehouseSelect → Main tabs.
 *
 * Bottom tabs (owner spec): Ready to Dispatch · Browse Companies · HOME in
 * the middle (raised yellow circle) · Cart · My Account. Orders live on the
 * stack and open from My Account.
 *
 * Top bar: a solid BLACK strip behind the system status bar (time, signal,
 * battery) so the phone UI never blends into app screens — on both Android
 * (incl. edge-to-edge devices) and iOS.
 */
import React from "react";
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { AppProvider, useApp, cartCount } from "./src/store/app";
import { C } from "./src/components/ui";
import { useSplashGate, SplashScreen } from "./src/screens/Splash";

/* ── cold-start screen loading (APK/iOS faster launch) ────────────────────────
 * Every screen used to be imported eagerly, so the WHOLE app (4,000 lines of
 * screens + their deps) was parsed and evaluated BEFORE the splash could
 * paint. Screens are navigation targets — only the one being visited needs to
 * evaluate, and only when it is first shown. Each is now a lazy require that
 * runs on first render (the RN-recommended inline-require pattern; the module
 * is evaluated once and cached for every later visit). Splash stays eager —
 * it IS the first paint. Same components, same props, zero behavior change. */
function lazyScreen(load: () => Record<string, React.ComponentType<Record<string, unknown>>>, exportName: string): React.ComponentType<Record<string, unknown>> {
  let Comp: React.ComponentType<Record<string, unknown>> | null = null;
  return function LazyScreen(props: Record<string, unknown>) {
    if (!Comp) Comp = load()[exportName];
    const Screen = Comp;
    return <Screen {...props} />;
  };
}
const LoginScreen = lazyScreen(() => require("./src/screens/Login"), "LoginScreen");
const ChangePasswordScreen = lazyScreen(() => require("./src/screens/ChangePassword"), "ChangePasswordScreen");
const WarehouseSelectScreen = lazyScreen(() => require("./src/screens/WarehouseSelect"), "WarehouseSelectScreen");
const HomeScreen = lazyScreen(() => require("./src/screens/Home"), "HomeScreen");
const ProductListScreen = lazyScreen(() => require("./src/screens/ProductList"), "ProductListScreen");
const ProductDetailScreen = lazyScreen(() => require("./src/screens/ProductDetail"), "ProductDetailScreen");
const CartScreen = lazyScreen(() => require("./src/screens/Cart"), "CartScreen");
const CheckoutScreen = lazyScreen(() => require("./src/screens/Checkout"), "CheckoutScreen");
const OrderSuccessScreen = lazyScreen(() => require("./src/screens/OrderSuccess"), "OrderSuccessScreen");
const OrdersScreen = lazyScreen(() => require("./src/screens/Orders"), "OrdersScreen");
const AccountScreen = lazyScreen(() => require("./src/screens/Account"), "AccountScreen");
const EditProfileScreen = lazyScreen(() => require("./src/screens/EditProfile"), "EditProfileScreen");
const CompaniesScreen = lazyScreen(() => require("./src/screens/Companies"), "CompaniesScreen");
const ReadyToDispatchScreen = lazyScreen(() => require("./src/screens/ReadyToDispatch"), "ReadyToDispatchScreen");

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

/** Bottom tab spec — left two, HOME centre (raised), right two. */
const TAB_META: Record<string, { icon: string; label: string }> = {
  ReadyToDispatch: { icon: "🚚", label: "Dispatch" },
  Companies: { icon: "🏭", label: "Companies" },
  Home: { icon: "🏠", label: "Home" },
  Cart: { icon: "🛒", label: "Cart" },
  Account: { icon: "👤", label: "My Account" },
};

/** stable per-screen wrapper identity — created ONCE at module level, never
 *  inside render, so React Navigation never remounts a tab screen */
function TabShell({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingTop: Math.max(insets.top, 24) }}>{children}</View>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function TabShellWrap(P: React.ComponentType<any>): React.ComponentType<any> {
  function TabShellWrapped(props: Record<string, unknown>) {
    return (
      <TabShell>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <P {...(props as any)} />
      </TabShell>
    );
  }
  return TabShellWrapped;
}
const DispatchTab = TabShellWrap(ReadyToDispatchScreen);
const CompaniesTab = TabShellWrap(CompaniesScreen);
const HomeTab = TabShellWrap(HomeScreen);
const CartTab = TabShellWrap(CartScreen);
const AccountTab = TabShellWrap(AccountScreen);
/** boot-time godown picker renders headerless too — same top-bar inset needed */
const WarehouseSelectBoot = TabShellWrap(WarehouseSelectScreen);

type TabBarProps = {
  state: { routes: { key: string; name: string }[]; index: number };
  navigation: { navigate: (name: string) => void };
  cartCount: number;
};

function TabBar({ state, navigation, cartCount: count }: TabBarProps) {
  // gesture-bar inset so labels never sit behind the Android pill / iOS home bar
  const insets = useSafeAreaInsets();
  return (
    <View style={[tab.wrap, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      {state.routes.map((route, i) => {
        const focused = state.index === i;
        const meta = TAB_META[route.name] ?? { icon: "•", label: route.name };
        if (route.name === "Home") {
          // centre HOME — raised yellow circle
          return (
            <Pressable key={route.key} style={tab.slot} onPress={() => navigation.navigate("Home")} accessibilityLabel="Home">
              <View style={[tab.centerCircle, focused && tab.centerCircleOn]}>
                <Text style={{ fontSize: 24 }}>{meta.icon}</Text>
              </View>
              <Text style={[tab.label, focused && tab.labelOn]}>{meta.label}</Text>
            </Pressable>
          );
        }
        return (
          <Pressable key={route.key} style={tab.slot} onPress={() => navigation.navigate(route.name)} accessibilityLabel={meta.label}>
            <View>
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.6 }}>{meta.icon}</Text>
              {route.name === "Cart" && count > 0 ? (
                <View style={tab.badge}>
                  <Text style={tab.badgeText}>{count > 99 ? "99+" : count}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[tab.label, focused && tab.labelOn]} numberOfLines={1}>{meta.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function MainTabs() {
  const { cart } = useApp();
  const count = cartCount(cart);
  return (
    <Tabs.Navigator
      tabBar={(props) => <TabBar state={props.state} navigation={props.navigation} cartCount={count} />}
      // the HOMEPAGE opens first — every cold start lands on Home
      initialRouteName="Home"
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="ReadyToDispatch" component={DispatchTab as never} />
      <Tabs.Screen name="Companies" component={CompaniesTab as never} />
      <Tabs.Screen name="Home" component={HomeTab as never} />
      <Tabs.Screen name="Cart" component={CartTab as never} />
      <Tabs.Screen name="Account" component={AccountTab as never} />
    </Tabs.Navigator>
  );
}

function Root({ splashDone }: { splashDone: boolean }) {
  const { booting, customer, warehouse } = useApp();
  if (!splashDone || booting) return <SplashScreen />;
  if (!customer) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Login" component={LoginScreen as never} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen as never} />
      </Stack.Navigator>
    );
  }
  if (customer.mustChangePassword) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen as never} />
      </Stack.Navigator>
    );
  }
  if (!warehouse) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="WarehouseSelect" component={WarehouseSelectBoot as never} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen as never} />
      </Stack.Navigator>
    );
  }
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: C.ink },
        headerTintColor: C.yellow,
        headerTitleStyle: { fontWeight: "900" },
        headerBackTitle: "",
      }}
    >
      <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
      <Stack.Screen name="ProductList" component={ProductListScreen as never} options={{ headerBackTitle: "" }} />
      <Stack.Screen name="Search" component={ProductListScreen as never} options={{ headerBackTitle: "" }} />
      <Stack.Screen name="ProductDetail" component={ProductDetailScreen as never} options={{ title: "Product", headerBackTitle: "" }} />
      <Stack.Screen name="Cart" component={CartScreen as never} options={{ title: "My cart", headerBackTitle: "" }} />
      <Stack.Screen name="Checkout" component={CheckoutScreen as never} options={{ title: "Checkout", headerBackTitle: "" }} />
      <Stack.Screen name="OrderSuccess" component={OrderSuccessScreen as never} options={{ title: "Order placed", headerBackTitle: "" }} />
      <Stack.Screen name="Orders" component={OrdersScreen as never} options={{ title: "My orders", headerBackTitle: "" }} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen as never} options={{ title: "Edit Profile", headerBackTitle: "" }} />
      <Stack.Screen name="ChangePassword" component={ChangePasswordScreen as never} options={{ title: "Password", headerBackTitle: "" }} />
      <Stack.Screen name="WarehouseSelect" component={WarehouseSelectScreen as never} options={{ title: "Change godown", headerBackTitle: "" }} />
    </Stack.Navigator>
  );
}

/** Solid black strip behind the phone's status bar (time / signal / battery)
 *  — drawn ABOVE everything so screens never bleed into the system top bar,
 *  on every device incl. Android 15 edge-to-edge and iOS notch phones. */
function BlackStatusBar() {
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: 0, right: 0, height: Math.max(insets.top, 24), backgroundColor: "#000000", zIndex: 999 }}
    />
  );
}

export default function App() {
  const { splashDone } = useSplashGate();
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: "#000000" }}>
        <StatusBar barStyle="light-content" />
        <AppProvider>
          <NavigationContainer>
            <Root splashDone={splashDone} />
          </NavigationContainer>
        </AppProvider>
        <BlackStatusBar />
      </View>
    </SafeAreaProvider>
  );
}

const tab = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    backgroundColor: C.ink,
    borderTopWidth: 1,
    borderTopColor: "#000000",
    paddingBottom: 6,
    paddingTop: 6,
    minHeight: 62,
  },
  slot: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  label: { fontSize: 9.5, fontWeight: "800", color: "#9CA3AF", letterSpacing: 0.2 },
  labelOn: { color: C.yellow },
  centerCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: C.yellow,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -22,
    borderWidth: 3,
    borderColor: C.ink,
  },
  centerCircleOn: { transform: [{ scale: 1.06 }] },
  badge: {
    position: "absolute",
    right: -10,
    top: -4,
    backgroundColor: C.amber,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "900" },
});
