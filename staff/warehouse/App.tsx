/**
 * DMK Mart Warehouse — staff app (owner spec: webview shell for staff tools).
 * Wraps the web portal at /warehouse in a native shell: brand splash, solid
 * black strip behind the system status bar, Android back-button handling and
 * an offline retry screen. The portal itself handles login, sessions and all
 * admin/warehouse logic — same account as the website.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Easing,
  Image,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewNavigation } from "react-native-webview";

const APP_TITLE = "DMK Mart Warehouse";
const START_URL = "https://b2b-dmk-mart.vercel.app/warehouse";
const SPLASH_MS = 2600;

const C = {
  yellow: "#FACC15",
  amber: "#F59E0B",
  ink: "#111111",
  bg: "#F9FAFB",
};

/* ── intro splash — brand logo blinks, then hands over to the portal ── */
function Splash() {
  const opacity = useRef(new Animated.Value(1)).current;
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const blink = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.2, duration: 480, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 480, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    blink.start();
    const fadeTimer = setTimeout(() => {
      blink.stop();
      setFading(true);
      Animated.timing(opacity, { toValue: 0, duration: 240, useNativeDriver: true }).start();
    }, SPLASH_MS - 260);
    return () => {
      blink.stop();
      clearTimeout(fadeTimer);
    };
  }, [opacity]);

  return (
    <View style={sp.wrap}>
      <Animated.Image source={require("./assets/icon.png")} style={[sp.logo, { opacity: fading ? 0 : opacity }]} resizeMode="contain" />
      <Text style={sp.title}>{APP_TITLE}</Text>
      <Text style={sp.sub}>Staff portal — DMK Mart B2B</Text>
    </View>
  );
}

/* ── portal shell ── */
function Portal() {
  const webRef = useRef<WebView>(null);
  const canGoBackRef = useRef(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const onNav = useCallback((state: WebViewNavigation) => {
    canGoBackRef.current = state.canGoBack;
  }, []);

  // Android back button → portal history first, app exit only at the root
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (canGoBackRef.current) {
        webRef.current?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  if (loadError) {
    return (
      <View style={st.errorWrap}>
        <Text style={st.errorTitle}>Can't reach the portal</Text>
        <Text style={st.errorBody}>Check the internet connection and try again.</Text>
        <Pressable
          style={st.retryBtn}
          onPress={() => {
            setLoadError(false);
            setReloadKey((k) => k + 1);
          }}
        >
          <Text style={st.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={st.wrap}>
      <WebView
        key={reloadKey}
        ref={webRef}
        source={{ uri: START_URL }}
        onNavigationStateChange={onNav}
        onRenderProcessGone={() => setLoadError(true)}
        onContentProcessDidTerminate={() => webRef.current?.reload()}
        javaScriptEnabled
        domStorageEnabled
        allowFileAccess
        allowsBackForwardNavigationGestures
        startInLoadingState
        renderLoading={() => (
          <View style={st.loadingWrap}>
            <ActivityIndicator color={C.amber} size="large" />
            <Text style={st.loadingText}>Loading {APP_TITLE}…</Text>
          </View>
        )}
        style={st.web}
      />
    </View>
  );
}

export default function App() {
  const [splash, setSplash] = useState(true);
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: "#000000" }}>
        <StatusBar barStyle="light-content" />
        {splash ? <Splash /> : <Portal />}
        {/* solid black strip behind the phone's time / signal / battery */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: Math.max(insets.top, 24),
            backgroundColor: "#000000",
            zIndex: 999,
          }}
        />
        {/* hand over exactly after the intro */}
        <SplashTimer onDone={() => setSplash(false)} />
      </View>
    </SafeAreaProvider>
  );
}

function SplashTimer({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, SPLASH_MS);
    return () => clearTimeout(t);
  }, [onDone]);
  return null;
}

const sp = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.ink, alignItems: "center", justifyContent: "center" },
  logo: { width: 120, height: 120, borderRadius: 26 },
  title: { color: C.yellow, fontSize: 24, fontWeight: "900", letterSpacing: 1, marginTop: 20 },
  sub: { color: "#9CA3AF", fontSize: 12.5, fontWeight: "700", marginTop: 6, letterSpacing: 0.4 },
});

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.bg },
  web: { flex: 1, backgroundColor: C.bg },
  loadingWrap: { flex: 1, backgroundColor: C.ink, alignItems: "center", justifyContent: "center", gap: 14 },
  loadingText: { color: "#9CA3AF", fontSize: 13, fontWeight: "700" },
  errorWrap: { flex: 1, backgroundColor: C.ink, alignItems: "center", justifyContent: "center", padding: 32 },
  errorTitle: { color: C.yellow, fontSize: 18, fontWeight: "900" },
  errorBody: { color: "#9CA3AF", fontSize: 13, marginTop: 8, textAlign: "center", lineHeight: 19 },
  retryBtn: { backgroundColor: C.yellow, borderRadius: 12, paddingHorizontal: 34, paddingVertical: 12, marginTop: 24 },
  retryText: { color: C.ink, fontWeight: "900", fontSize: 15 },
});
