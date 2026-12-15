/**
 * Login — the SAME door as the website (src/app/login/page.tsx), native:
 *   • Sign in        — mobile/email + password (same accounts, same API)
 *   • Create account — B2B signup straight from the app. Accounts land PENDING
 *     and open when the DMK Mart team approves them (same /api/auth/register
 *     the website posts to). The shop location is pinned automatically:
 *     device GPS when available, otherwise the pincode is geocoded server-side
 *     — the same lat/lng the admin Store Map shows for website signups.
 */
import React, { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { endpoints } from "../lib/api";
import { useApp } from "../store/app";
import { Btn, C, ErrorNote, Spacing, styles as ui } from "../components/ui";

const TYPES = [
  { key: "RETAILER", label: "Retailer" },
  { key: "SEMI_WHOLESALE", label: "Semi-Wholesaler" },
  { key: "WHOLESALE", label: "Wholesaler" },
  { key: "DISTRIBUTOR", label: "Distributor" },
];

/** minimal shape of the host geolocation provider (RN bridges navigator.geolocation) */
type GeoProvider = {
  getCurrentPosition: (
    ok: (p: { coords: { latitude: number; longitude: number } }) => void,
    err?: (e: unknown) => void,
    opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ) => void;
};

/** device GPS — one-shot, never blocks signup (permission denial → null) */
async function gpsOnce(): Promise<{ lat: number; lng: number; source: "GPS" | "MAP" } | null> {
  try {
    if (Platform.OS === "android") {
      const perm = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION, {
        title: "Pin your shop location",
        message: "DMK Mart uses your location once, at signup, to pin your shop on the delivery map.",
        buttonPositive: "Allow",
        buttonNegative: "Not now",
      });
      if (perm !== PermissionsAndroid.RESULTS.GRANTED) return null;
    }
    const geo = (globalThis as { navigator?: { geolocation?: GeoProvider } }).navigator?.geolocation;
    if (!geo) return null;
    return await new Promise((resolve) => {
      geo.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: "GPS" }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    });
  } catch {
    return null;
  }
}

export function LoginScreen() {
  const { loginDone } = useApp();
  const [tab, setTab] = useState<"login" | "register">("login");

  // sign in
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pending, setPending] = useState(false);

  // create account
  const [reg, setReg] = useState({
    name: "", shopName: "", phone: "", email: "",
    customerType: "RETAILER", gstin: "", city: "", pincode: "",
    password: "", confirm: "",
  });
  const [regErr, setRegErr] = useState("");
  const [regBusy, setRegBusy] = useState(false);
  const [regDone, setRegDone] = useState(false);

  const go = async () => {
    setErr("");
    setPending(false);
    if (!id.trim() || !pw) {
      setErr("Enter your mobile number / email and password.");
      return;
    }
    setBusy(true);
    try {
      const r = await endpoints.login(id.trim(), pw);
      await loginDone(r.token, r.customer);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Login failed";
      setErr(msg);
      // the login API answers 403 while the account awaits admin approval
      if (e instanceof Error && "status" in e && (e as { status?: number }).status === 403) setPending(true);
    } finally {
      setBusy(false);
    }
  };

  const setR = (k: keyof typeof reg, v: string) => setReg((cur) => ({ ...cur, [k]: v }));

  const doRegister = async () => {
    setRegErr("");
    const phone = reg.phone.replace(/\s/g, "").replace(/^\+?91/, "");
    if (reg.name.trim().length < 2 || reg.shopName.trim().length < 2) { setRegErr("Enter your name and shop name."); return; }
    if (!/^[6-9]\d{9}$/.test(phone)) { setRegErr("Enter a valid 10-digit mobile number."); return; }
    if (reg.password.length < 6) { setRegErr("Password must be at least 6 characters."); return; }
    if (reg.password !== reg.confirm) { setRegErr("Passwords do not match."); return; }
    if (reg.city.trim().length < 2) { setRegErr("Enter the city / town of your shop."); return; }
    if (!/^\d{6}$/.test(reg.pincode)) { setRegErr("Enter the 6-digit pincode of your shop location."); return; }
    setRegBusy(true);
    try {
      // shop location pin — device GPS first, then the pincode geocoded
      // server-side (the same lat/lng the admin Store Map shows for the web)
      let loc = await gpsOnce();
      if (!loc) {
        const hits = await endpoints.geocode(reg.pincode || reg.city).catch(() => null);
        const hit = hits?.results?.[0];
        loc = hit ? { lat: hit.lat, lng: hit.lng, source: "MAP" } : null;
      }
      if (!loc) {
        setRegErr("Could not pin your shop location. Check the pincode, or turn on location and try again.");
        return;
      }
      await endpoints.register({
        name: reg.name.trim(),
        shopName: reg.shopName.trim(),
        phone,
        email: reg.email.trim() || undefined,
        password: reg.password,
        customerType: reg.customerType,
        gstin: reg.gstin.trim() || undefined,
        city: reg.city.trim(),
        pincode: reg.pincode,
        lat: loc.lat,
        lng: loc.lng,
        geoSource: loc.source,
      });
      setRegDone(true);
    } catch (e) {
      setRegErr(e instanceof Error ? e.message : "Signup failed — please try again.");
    } finally {
      setRegBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.ink }} behavior={Platform.OS === "android" ? undefined : "padding"}>
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
        <View style={st.brandBlock}>
          <View style={st.logoBox}>
            <Image source={require("../../assets/icon.png")} style={st.logo} />
          </View>
          <Text style={st.title}>DMK Mart B2B</Text>
          <Text style={st.sub}>Wholesale partner app — same account as the website</Text>
        </View>

        <View style={st.form}>
          {regDone ? (
            /* success — the account awaits admin approval (site parity) */
            <View style={{ alignItems: "center", paddingVertical: Spacing.m }}>
              <Text style={{ fontSize: 40 }}>✅</Text>
              <Text style={st.regDoneTitle}>Account created!</Text>
              <Text style={st.regDoneBody}>
                It will open as soon as the DMK Mart team verifies your business — you will get a WhatsApp message once approved.
              </Text>
              <View style={{ marginTop: Spacing.l, width: 200 }}>
                <Btn label="Back to sign in" kind="dark" small onPress={() => { setTab("login"); setRegDone(false); }} />
              </View>
            </View>
          ) : (
            <>
              {/* segmented tabs — Sign in | Create account (website parity) */}
              <View style={st.tabs}>
                {(["login", "register"] as const).map((k) => (
                  <Pressable
                    key={k}
                    onPress={() => { setTab(k); setErr(""); setRegErr(""); setPending(false); }}
                    style={[st.tab, tab === k && st.tabOn]}
                  >
                    <Text style={[st.tabText, tab === k && st.tabTextOn]}>{k === "login" ? "Sign in" : "Create account"}</Text>
                  </Pressable>
                ))}
              </View>

              {tab === "login" ? (
                <>
                  <Text style={st.label}>Mobile number or email</Text>
                  <TextInput
                    value={id}
                    onChangeText={setId}
                    placeholder="e.g. 9876543210"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="default"
                    style={ui.input}
                  />
                  <Text style={[st.label, { marginTop: Spacing.m }]}>Password</Text>
                  <TextInput
                    value={pw}
                    onChangeText={setPw}
                    placeholder="Your password"
                    placeholderTextColor="#9CA3AF"
                    secureTextEntry
                    autoCapitalize="none"
                    style={ui.input}
                  />
                  <ErrorNote msg={err} />
                  {pending ? (
                    <Text style={st.pendingNote}>You will be able to sign in the moment the team approves your account.</Text>
                  ) : null}
                  <View style={{ marginTop: Spacing.l }}>
                    <Btn label="Login" onPress={go} loading={busy} />
                  </View>
                  <Text style={st.note}>
                    Forgot your password? Call us on +91 93095 75173 — the DMK Mart team resets it for you.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={st.label}>Your name *</Text>
                  <TextInput value={reg.name} onChangeText={(v) => setR("name", v)} placeholder="Full name" placeholderTextColor="#9CA3AF" autoCapitalize="words" style={ui.input} />
                  <Text style={[st.label, { marginTop: Spacing.s }]}>Shop name *</Text>
                  <TextInput value={reg.shopName} onChangeText={(v) => setR("shopName", v)} placeholder="Shop / firm name" placeholderTextColor="#9CA3AF" autoCapitalize="words" style={ui.input} />
                  <View style={{ flexDirection: "row", gap: Spacing.s, marginTop: Spacing.s }}>
                    <View style={{ flex: 1 }}>
                      <Text style={st.label}>Mobile *</Text>
                      <TextInput value={reg.phone} onChangeText={(v) => setR("phone", v.replace(/[^0-9+ ]/g, ""))} placeholder="9876543210" placeholderTextColor="#9CA3AF" keyboardType="phone-pad" style={ui.input} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={st.label}>Email (optional)</Text>
                      <TextInput value={reg.email} onChangeText={(v) => setR("email", v)} placeholder="you@shop.com" placeholderTextColor="#9CA3AF" autoCapitalize="none" keyboardType="email-address" style={ui.input} />
                    </View>
                  </View>
                  <Text style={[st.label, { marginTop: Spacing.s }]}>Business type *</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing.s }}>
                    {TYPES.map((t) => (
                      <Pressable key={t.key} onPress={() => setR("customerType", t.key)} style={[st.typeChip, reg.customerType === t.key && st.typeChipOn]}>
                        <Text style={[st.typeChipText, reg.customerType === t.key && st.typeChipTextOn]}>{t.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <View style={{ flexDirection: "row", gap: Spacing.s, marginTop: Spacing.s }}>
                    <View style={{ flex: 1 }}>
                      <Text style={st.label}>City / town *</Text>
                      <TextInput value={reg.city} onChangeText={(v) => setR("city", v)} placeholder="e.g. Pune" placeholderTextColor="#9CA3AF" autoCapitalize="words" style={ui.input} />
                    </View>
                    <View style={{ width: 120 }}>
                      <Text style={st.label}>Pincode *</Text>
                      <TextInput value={reg.pincode} onChangeText={(v) => setR("pincode", v.replace(/\D/g, "").slice(0, 6))} placeholder="411019" placeholderTextColor="#9CA3AF" keyboardType="number-pad" style={ui.input} />
                    </View>
                  </View>
                  <Text style={[st.label, { marginTop: Spacing.s }]}>GSTIN (optional)</Text>
                  <TextInput value={reg.gstin} onChangeText={(v) => setR("gstin", v.toUpperCase())} placeholder="GST number" placeholderTextColor="#9CA3AF" autoCapitalize="characters" style={ui.input} />
                  <View style={{ flexDirection: "row", gap: Spacing.s, marginTop: Spacing.s }}>
                    <View style={{ flex: 1 }}>
                      <Text style={st.label}>Password *</Text>
                      <TextInput value={reg.password} onChangeText={(v) => setR("password", v)} placeholder="At least 6 characters" placeholderTextColor="#9CA3AF" secureTextEntry autoCapitalize="none" style={ui.input} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={st.label}>Confirm *</Text>
                      <TextInput value={reg.confirm} onChangeText={(v) => setR("confirm", v)} placeholder="Repeat password" placeholderTextColor="#9CA3AF" secureTextEntry autoCapitalize="none" style={ui.input} />
                    </View>
                  </View>
                  <Text style={st.geoNote}>📍 Your shop location is pinned automatically (GPS or pincode) — the same delivery map our team uses.</Text>
                  <ErrorNote msg={regErr} />
                  <View style={{ marginTop: Spacing.l }}>
                    <Btn label="Create account" onPress={doRegister} loading={regBusy} kind="dark" />
                  </View>
                  <Text style={st.note}>
                    Sign-up is free. Our team verifies your business and assigns your price tier — no self-selected rates.
                  </Text>
                </>
              )}
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  wrap: { flexGrow: 1, backgroundColor: C.ink, padding: Spacing.xl, justifyContent: "center" },
  brandBlock: { alignItems: "center", marginBottom: Spacing.xl },
  logoBox: { backgroundColor: C.yellow, borderRadius: 28, padding: 14, marginBottom: Spacing.m },
  logo: { width: 72, height: 72, borderRadius: 14 },
  title: { color: C.yellow, fontSize: 30, fontWeight: "900", letterSpacing: 1 },
  sub: { color: "#9CA3AF", fontSize: 13, marginTop: 4, textAlign: "center" },
  form: { backgroundColor: C.white, borderRadius: 18, padding: Spacing.l },
  tabs: { flexDirection: "row", backgroundColor: "#F3F4F6", borderRadius: 999, padding: 3, marginBottom: Spacing.l },
  tab: { flex: 1, borderRadius: 999, paddingVertical: 9, alignItems: "center" },
  tabOn: { backgroundColor: C.ink },
  tabText: { fontSize: 13, fontWeight: "800", color: C.gray },
  tabTextOn: { color: C.yellow },
  label: { fontSize: 12.5, fontWeight: "800", color: C.dark, marginBottom: 6 },
  typeChip: { borderWidth: 1.5, borderColor: C.lightGray, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: C.white },
  typeChipOn: { borderColor: C.ink, backgroundColor: "#FEF9C3" },
  typeChipText: { fontSize: 12, fontWeight: "700", color: C.gray },
  typeChipTextOn: { color: C.ink, fontWeight: "900" },
  geoNote: { fontSize: 10.5, color: C.gray, marginTop: Spacing.s, lineHeight: 14 },
  pendingNote: { fontSize: 11.5, color: C.orange, marginTop: Spacing.s, lineHeight: 15, fontWeight: "600" },
  note: { color: C.gray, fontSize: 12.5, marginTop: Spacing.m, lineHeight: 18 },
  regDoneTitle: { fontSize: 18, fontWeight: "900", color: C.ink, marginTop: Spacing.s },
  regDoneBody: { fontSize: 12.5, color: C.gray, marginTop: Spacing.s, lineHeight: 18, textAlign: "center", paddingHorizontal: Spacing.m },
});
