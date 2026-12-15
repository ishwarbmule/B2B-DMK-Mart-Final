/** Intro splash (owner requirement) — the brand logo blinks on ink for a full
 *  4 seconds before the app flows on. Pure JS so it plays identically on
 *  Android and iOS right after the JS bundle loads.
 *
 *  The 4-second gate lives in useSplashGate(), which is mounted ONCE at the
 *  app root (never unmounts → the timer never restarts). SplashScreen is the
 *  pure visual: the logo blinks ~4 cycles, fades out in the last 300 ms. */
import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, StyleSheet, Text, View } from "react-native";
import { C } from "../components/ui";

export const SPLASH_MS = 4000;

/** 4-second intro gate — call at the app root, outside any conditional tree. */
export function useSplashGate() {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDone(true), SPLASH_MS);
    return () => clearTimeout(t);
  }, []);
  return { splashDone: done };
}

export function SplashScreen() {
  const opacity = useRef(new Animated.Value(1)).current;
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const blink = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.2, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    blink.start();
    // stop blinking near the end and fade the intro out
    const fadeTimer = setTimeout(() => {
      blink.stop();
      setFading(true);
      Animated.timing(opacity, { toValue: 0, duration: 260, useNativeDriver: true }).start();
    }, SPLASH_MS - 300);
    return () => {
      blink.stop();
      clearTimeout(fadeTimer);
    };
  }, [opacity]);

  return (
    <View style={st.wrap}>
      <Animated.Image
        source={require("../../assets/icon.png")}
        style={[st.logo, { opacity: fading ? 0 : opacity }]}
        resizeMode="contain"
      />
      <Text style={st.title}>DMK Mart B2B</Text>
      <Text style={st.sub}>Wholesale partner app</Text>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.ink, alignItems: "center", justifyContent: "center" },
  logo: { width: 132, height: 132, borderRadius: 28 },
  title: { color: C.yellow, fontSize: 27, fontWeight: "900", letterSpacing: 1, marginTop: 22 },
  sub: { color: "#9CA3AF", fontSize: 13, fontWeight: "700", marginTop: 6, letterSpacing: 0.4 },
});
