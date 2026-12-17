/**
 * Edit Profile — the buyer completes/updates their profile (owner rule: the
 * profile must be COMPLETE before buying — identity + store location pin +
 * at least one store photo).
 *
 *  • Fields: name, shopName, email, GSTIN, shop address, city, pincode
 *    (PATCH /api/auth/me — the same endpoint the website account page uses)
 *  • Store location: one-tap GPS pin ("Use my current location")
 *  • Store photos: pick from the gallery (react-native-image-picker) and
 *    upload to Cloudinary via /api/account/store-photos — thumbnails with
 *    a delete chip, max 12 (same cap as the website)
 *  • The missing-fields checklist (from /api/auth/me) is shown at the top so
 *    the buyer knows exactly what still blocks purchasing.
 */
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { launchImageLibrary } from "react-native-image-picker";
import { endpoints, type Customer } from "../lib/api";
import { Btn, C, ErrorNote, Spacing, styles as ui } from "../components/ui";
import { useApp } from "../store/app";
import { cdn } from "../lib/img";

/** minimal shape of the host geolocation provider (RN bridges navigator.geolocation) */
type GeoProvider = {
  getCurrentPosition: (
    ok: (pos: { coords: { latitude: number; longitude: number } }) => void,
    err: () => void,
    opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ) => void;
};

async function gpsOnce(): Promise<{ lat: number; lng: number } | null> {
  try {
    if (Platform.OS === "android") {
      const perm = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION, {
        title: "Pin your shop location",
        message: "DMK Mart uses your location once to pin your shop on the delivery map.",
        buttonPositive: "Allow",
        buttonNegative: "Not now",
      });
      if (perm !== PermissionsAndroid.RESULTS.GRANTED) return null;
    }
    const geo = (globalThis as { navigator?: { geolocation?: GeoProvider } }).navigator?.geolocation;
    if (!geo) return null;
    return await new Promise((resolve) => {
      geo.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    });
  } catch {
    return null;
  }
}

type Nav = {
  navigation: { goBack: () => void; navigate: (s: string, p?: unknown) => void };
};

const MAX_PHOTOS = 12;

export function EditProfileScreen({ navigation }: Nav) {
  const { customer, refreshMe } = useApp();
  const [form, setForm] = useState({
    name: customer?.name ?? "",
    shopName: customer?.shopName ?? "",
    email: customer?.email ?? "",
    gstin: customer?.gstin ?? "",
    address: customer?.address ?? "",
    city: customer?.city ?? "",
    pincode: customer?.pincode ?? "",
  });
  const [lat, setLat] = useState<number | null>(customer?.lat ?? null);
  const [lng, setLng] = useState<number | null>(customer?.lng ?? null);
  const [photos, setPhotos] = useState<string[]>(customer?.storePhotos ?? []);
  const [pinning, setPinning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");
  const missing = customer?.missingProfile ?? [];

  // keep photos in sync when /me refreshes underneath us
  useEffect(() => {
    if (customer?.storePhotos?.length) setPhotos(customer.storePhotos);
  }, [customer?.storePhotos?.length]);

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const pinLocation = async () => {
    setPinning(true);
    const loc = await gpsOnce();
    setPinning(false);
    if (!loc) {
      Alert.alert("Location unavailable", "Allow location permission (or check GPS) and try again — or complete your address fields manually.");
      return;
    }
    setLat(loc.lat);
    setLng(loc.lng);
    Alert.alert("Location pinned", "Your shop location is saved when you tap Save.");
  };

  const addPhoto = () => {
    if (photos.length >= MAX_PHOTOS) {
      Alert.alert("Photo limit", `You can store up to ${MAX_PHOTOS} photos — remove some first.`);
      return;
    }
    launchImageLibrary(
      { mediaType: "photo", quality: 0.7, selectionLimit: 1, includeBase64: false },
      async (res) => {
        const asset = res.assets?.[0];
        if (!asset?.uri) return; // user cancelled
        setUploading(true);
        setErr("");
        try {
          const d = await endpoints.uploadStorePhoto(asset.uri, asset.fileName || `store-${Date.now()}.jpg`, asset.type || "image/jpeg");
          setPhotos(d.photos);
          await refreshMe();
          Alert.alert("Photo added", "Store photo uploaded.");
        } catch (e) {
          setErr(e instanceof Error ? e.message : "Photo upload failed");
        } finally {
          setUploading(false);
        }
      },
    );
  };

  const removePhoto = async (url: string) => {
    try {
      const d = await endpoints.deleteStorePhoto(url);
      setPhotos(d.photos ?? []);
      await refreshMe();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not remove photo");
    }
  };

  const save = async () => {
    const name = form.name.trim();
    const shopName = form.shopName.trim();
    if (name.length < 2) return setErr("Enter your name (min 2 characters)");
    if (shopName.length < 2) return setErr("Enter your shop / firm name (min 2 characters)");
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return setErr("Enter a valid email address");
    if (form.pincode.trim() && !/^\d{6}$/.test(form.pincode.trim())) return setErr("Pincode must be 6 digits");
    setSaving(true);
    setErr("");
    try {
      await endpoints.updateProfile({
        name,
        shopName,
        email: form.email.trim(),
        gstin: form.gstin.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        pincode: form.pincode.trim(),
        ...(lat != null && lng != null ? { lat, lng, geoSource: "GPS" } : {}),
      });
      await refreshMe();
      Alert.alert("Profile saved", "Your account details are updated.", [{ text: "OK", onPress: () => navigation.goBack() }]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: Spacing.l, paddingBottom: Spacing.xl * 2 }}>
      <Text style={ui.h1}>Edit Profile</Text>
      <Text style={[ui.muted, { marginTop: 2, marginBottom: Spacing.l }]}>
        Complete every step to unlock buying — it helps our team verify your business.
      </Text>

      {missing.length > 0 && (
        <View style={st.gateCard}>
          <Text style={st.gateTitle}>Still missing ({missing.length})</Text>
          {missing.map((m) => (
            <Text key={m} style={st.gateItem}>• {m}</Text>
          ))}
        </View>
      )}

      <ErrorNote msg={err} />

      <Text style={st.label}>Owner name *</Text>
      <TextInput style={ui.input} value={form.name} onChangeText={set("name")} placeholder="Your full name" placeholderTextColor="#9CA3AF" />

      <Text style={st.label}>Shop / firm name *</Text>
      <TextInput style={ui.input} value={form.shopName} onChangeText={set("shopName")} placeholder="Shop name" placeholderTextColor="#9CA3AF" />

      <Text style={st.label}>Email *</Text>
      <TextInput style={ui.input} value={form.email} onChangeText={set("email")} placeholder="you@example.com" placeholderTextColor="#9CA3AF" autoCapitalize="none" keyboardType="email-address" />

      <Text style={st.label}>GSTIN *</Text>
      <TextInput style={ui.input} value={form.gstin} onChangeText={set("gstin")} placeholder="27ABCDE1234F1Z5" placeholderTextColor="#9CA3AF" autoCapitalize="characters" />

      <Text style={st.label}>Shop address *</Text>
      <TextInput style={[ui.input, { height: 80, textAlignVertical: "top" }]} value={form.address} onChangeText={set("address")} multiline placeholder="Shop no, street, area" placeholderTextColor="#9CA3AF" />

      <View style={{ flexDirection: "row", gap: Spacing.m }}>
        <View style={{ flex: 1 }}>
          <Text style={st.label}>City *</Text>
          <TextInput style={ui.input} value={form.city} onChangeText={set("city")} placeholder="City" placeholderTextColor="#9CA3AF" />
        </View>
        <View style={{ width: 110 }}>
          <Text style={st.label}>Pincode *</Text>
          <TextInput style={ui.input} value={form.pincode} onChangeText={set("pincode")} placeholder="411001" placeholderTextColor="#9CA3AF" keyboardType="number-pad" maxLength={6} />
        </View>
      </View>

      {/* STORE LOCATION */}
      <Text style={st.label}>Store location pin *</Text>
      <View style={st.locCard}>
        <Text style={st.locText}>
          {lat != null && lng != null ? `Pinned at ${lat.toFixed(4)}, ${lng.toFixed(4)}` : "Not pinned yet — tap the button to pin your shop"}
        </Text>
        <Btn label={pinning ? "Locating…" : "Use my current location"} kind="dark" small onPress={pinLocation} loading={pinning} disabled={pinning} />
      </View>

      {/* STORE PHOTOS */}
      <Text style={st.label}>Store photos * ({photos.length}/{MAX_PHOTOS})</Text>
      <View style={st.photoCard}>
        {photos.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: photos.length ? Spacing.m : 0 }}>
            {photos.map((url) => (
              <View key={url} style={st.photoWrap}>
                <Image source={{ uri: cdn(url, 240) }} style={st.photo} />
                <Pressable style={st.photoDel} onPress={() => removePhoto(url)}>
                  <Text style={st.photoDelText}>✕</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
        <Btn label={uploading ? "Uploading…" : "Add shop photo"} kind="outline" small onPress={addPhoto} loading={uploading} disabled={uploading} />
        <Text style={st.photoHint}>Clear photo(s) of your shop front / interior — needed before you can buy.</Text>
      </View>

      <View style={{ marginTop: Spacing.l }}>
        <Btn label="Save profile" onPress={save} loading={saving} disabled={saving} />
      </View>
      {saving || uploading ? <ActivityIndicator color={C.amber} style={{ marginTop: Spacing.m }} /> : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  gateCard: {
    backgroundColor: C.orangeBg,
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 12,
    padding: Spacing.m,
    marginBottom: Spacing.l,
  },
  gateTitle: { fontSize: 13, fontWeight: "900", color: C.orange, marginBottom: 6 },
  gateItem: { fontSize: 13, color: "#92400E", fontWeight: "600", marginTop: 2 },
  label: { fontSize: 13, fontWeight: "800", color: C.ink, marginTop: Spacing.m, marginBottom: 6 },
  locCard: { backgroundColor: C.white, borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, padding: Spacing.m, gap: Spacing.s },
  locText: { fontSize: 13, color: C.dark, fontWeight: "600" },
  photoCard: { backgroundColor: C.white, borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, padding: Spacing.m },
  photoWrap: { marginRight: Spacing.m, position: "relative" },
  photo: { width: 84, height: 84, borderRadius: 10, backgroundColor: "#F3F4F6" },
  photoDel: { position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: C.red, alignItems: "center", justifyContent: "center" },
  photoDelText: { color: C.white, fontSize: 12, fontWeight: "900" },
  photoHint: { fontSize: 11.5, color: C.gray, marginTop: Spacing.s },
});
