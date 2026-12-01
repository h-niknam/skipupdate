// SkipUpdate React Native example (Expo): the "Shop" screen. Every value comes from the generated constants in
// src/su.ts (skipupdate pull --react-native src/su.ts --assets assets/su-assets), which read them through the SDK.
//
//   EXPO_PUBLIC_SU_KEY="http://su_test_…@localhost:8788" npx expo start
//
// EXPO_PUBLIC_SU_COUNTRY=DE pretends to be in Germany; EXPO_PUBLIC_SU_VERSION and EXPO_PUBLIC_SU_BUILD replace
// app.json's version and build. Without a key the app shows its built-in values.
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { useState, type ReactNode } from "react";
import { Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SU, parseClientKey, useSkipUpdate, type SUAppearance } from "skipupdate-react-native";
import { SU_ASSETS, SU_DEFAULTS, SUBool, SUColor, SUConst, SUEnum, SUFloat, SUImage, SUInt, SUScale, SUSize, SUString, SUURL } from "./src/su";

const KEY = process.env.EXPO_PUBLIC_SU_KEY ?? "";
const COUNTRY = process.env.EXPO_PUBLIC_SU_COUNTRY ?? "";
const app = Constants.expoConfig;

// Once, when the app starts: the built-in values at once, then the saved ones, then a download in the background.
SU.start({
  key: KEY,
  defaults: SU_DEFAULTS,
  assets: SU_ASSETS, // the banner shows offline and on the first launch
  storage: AsyncStorage, // keeps the install id, the language choice and the last download
  version: process.env.EXPO_PUBLIC_SU_VERSION || app?.version,
  build: process.env.EXPO_PUBLIC_SU_BUILD || (Platform.OS === "ios" ? app?.ios?.buildNumber : app?.android?.versionCode),
  country: COUNTRY || undefined,
  debugLogs: true,
});

const BASE_PRICE = 10;
const LANGUAGE_NAMES: Record<string, string> = { en: "English", de: "Deutsch", ru: "Русский" };
const APPEARANCES: { value: SUAppearance; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const LIGHT = { page: "#FFFFFF", text: "#111827", muted: "#6B7280", line: "#D1D5DB", chip: "#E5E7EB" };
const DARK = { page: "#0B0D11", text: "#F3F4F6", muted: "#9CA3AF", line: "#374151", chip: "#1F2937" };

/** Black or white, whichever reads better on `color` ("#RRGGBB"). */
function readableOn(color: string): string {
  const match = /^#([0-9a-f]{6})/i.exec(color);
  if (!match) return "#FFFFFF";
  const rgb = parseInt(match[1], 16);
  const [r, g, b] = [rgb >> 16, (rgb >> 8) & 255, rgb & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#FFFFFF";
}

export default function App() {
  const su = useSkipUpdate(); // re-renders this screen whenever SkipUpdate values change
  const [count, setCount] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState("");
  const colors = su.isDark ? DARK : LIGHT;

  // The saved values load in a few milliseconds; waiting for them avoids showing the built-in ones for a moment.
  if (!su.ready) return <View style={{ flex: 1, backgroundColor: colors.page }} />;

  const max = SUInt.MAX_ITEMS;
  const items = Math.min(Math.max(count, 0), Math.max(max, 0));
  const refresh = async () => {
    setRefreshing(true);
    setStatus("Refreshing…");
    await SU.refresh(); // never rejects: a failed request keeps the current values
    setRefreshing(false);
    setStatus(`Checked at ${new Date().toLocaleTimeString()}`);
  };
  const text = { color: colors.text };
  const muted = { color: colors.muted };

  return (
    <View style={[styles.page, { backgroundColor: colors.page }]}>
      <StatusBar style={su.isDark ? "light" : "dark"} />
      <View style={styles.bar}>
        <Text style={[styles.brand, text]}>Shop</Text>
        <Text style={[styles.small, muted]}>Release {su.release} · {su.environment || "–"}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
        {KEY === "" && (
          <Text style={[styles.notice, { backgroundColor: colors.chip, color: colors.text }]}>
            No EXPO_PUBLIC_SU_KEY, so this shows the built-in values. Start with EXPO_PUBLIC_SU_KEY="http://su_test_…@localhost:8788" to load the published ones.
          </Text>
        )}
        <Text style={[styles.title, text]}>{SUString.HOME_TITLE}</Text>
        <Text style={[styles.welcome, text]}>{SUString.WELCOME("Sam")}</Text>
        <Image
          source={SUImage.HOME_BANNER}
          resizeMode={SUScale.BANNER_SCALE}
          style={[styles.banner, { width: SUSize.BANNER_WIDTH }]}
          accessibilityLabel="Banner"
        />
        <Text style={[styles.promo, { color: SUColor.PRIMARY }]}>{SUString.PROMO_TEXT}</Text>

        <Card>
          <View style={styles.row}>
            <Text style={[styles.cardTitle, text]}>Cart</Text>
            {SUBool.NEW_CHECKOUT && <Text style={[styles.badge, { backgroundColor: colors.chip, color: colors.text }]}>New checkout</Text>}
          </View>
          <View style={styles.stepper}>
            <Round label="−" hint="Remove one item" disabled={items <= 0} onPress={() => setCount(items - 1)} colors={colors} />
            <Text style={[styles.count, text]}>{SUString.CART_COUNT(items)}</Text>
            <Round label="+" hint="Add one item" disabled={items >= max} onPress={() => setCount(items + 1)} colors={colors} />
          </View>
          <Text style={[styles.small, styles.center, muted]}>At most {max} items</Text>
          <Text style={[styles.price, text]}>
            Total <Text style={styles.bold}>{(BASE_PRICE * SUFloat.PRICE_FACTOR).toFixed(2)}</Text>
            <Text style={muted}>  (10.00 × {SUFloat.PRICE_FACTOR})</Text>
          </Text>
          <CheckoutButton />
        </Card>

        <Card>
          <Text style={[styles.cardTitle, text]}>Help</Text>
          <Info label="Write to" value={SUConst.SUPPORT_EMAIL} colors={colors} />
          <Info label="Terms of service" value={SUURL.TERMS_URL} colors={colors} />
        </Card>

        <Card>
          <Text style={[styles.cardTitle, text]}>Try it</Text>
          <Text style={[styles.label, muted]}>Language</Text>
          <Segments
            options={su.languages.map((tag) => ({ value: tag, label: LANGUAGE_NAMES[tag] ?? tag }))}
            selected={su.language}
            onSelect={(tag) => (SU.language = tag)} // saved for the next launch; useSkipUpdate() re-renders
            colors={colors}
          />
          <Text style={[styles.label, muted]}>Appearance</Text>
          <Segments options={APPEARANCES} selected={su.appearance} onSelect={(value) => (SU.appearance = value)} colors={colors} />
          <View style={[styles.row, styles.gap]}>
            <Pressable accessibilityRole="button" onPress={refresh} style={[styles.outline, { borderColor: colors.line }]}>
              <Text style={text}>Refresh</Text>
            </Pressable>
            <Text style={[styles.small, muted, styles.flex]}>{status}</Text>
          </View>
          <Info label="Values" value={su.release > 0 ? `published (release ${su.release})` : "built in"} colors={colors} />
          <Info label="Server" value={parseClientKey(KEY)?.base ?? "none (built-in values only)"} colors={colors} />
          <Info label="Country" value={COUNTRY ? COUNTRY.toUpperCase() : "from the IP address"} colors={colors} />
          <Info label="Install id" value={SU.installId} colors={colors} />
        </Card>

        <Card>
          <Text style={[styles.cardTitle, text]}>Theme values</Text>
          <Info label="PRIMARY" value={SUColor.PRIMARY} swatch={SUColor.PRIMARY} colors={colors} />
          <Info label="CARD_BACKGROUND" value={SUColor.CARD_BACKGROUND} swatch={SUColor.CARD_BACKGROUND} colors={colors} />
          <Info label="CARD_PADDING" value={String(SUSize.CARD_PADDING)} colors={colors} />
          <Info label="BANNER_WIDTH" value={String(SUSize.BANNER_WIDTH)} colors={colors} />
          <Info label="BANNER_SCALE" value={SUScale.BANNER_SCALE} colors={colors} />
          <Info label="CHECKOUT_STYLE" value={SUEnum.CHECKOUT_STYLE} colors={colors} />
          <Info label="OLD_PROMO (deprecated)" value={SUConst.OLD_PROMO} colors={colors} />
        </Card>
      </ScrollView>
    </View>
  );
}

/** The checkout button: text, color and look all come from SkipUpdate. */
function CheckoutButton() {
  const color = SUColor.PRIMARY;
  const look = {
    classic: { height: 50, borderRadius: 12, fontSize: 16, fontWeight: "600" as const, upper: false },
    compact: { height: 40, borderRadius: 20, fontSize: 14, fontWeight: "600" as const, upper: false },
    bold: { height: 58, borderRadius: 8, fontSize: 18, fontWeight: "900" as const, upper: true },
  }[SUEnum.CHECKOUT_STYLE];
  const label = SUString.CHECKOUT_BUTTON;
  return (
    <Pressable accessibilityRole="button" style={[styles.checkout, { backgroundColor: color, height: look.height, borderRadius: look.borderRadius }]}>
      <Text style={{ color: readableOn(color), fontSize: look.fontSize, fontWeight: look.fontWeight, letterSpacing: look.upper ? 1 : 0 }}>
        {look.upper ? label.toUpperCase() : label}
      </Text>
    </Pressable>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <View style={[styles.card, { backgroundColor: SUColor.CARD_BACKGROUND, padding: SUSize.CARD_PADDING }]}>{children}</View>;
}

type Colors = typeof LIGHT;

function Info({ label, value, swatch, colors }: { label: string; value: string; swatch?: string; colors: Colors }) {
  return (
    <View style={styles.info}>
      <Text style={[styles.small, styles.flex, { color: colors.muted }]}>{label}</Text>
      <View style={styles.valueRow}>
        {swatch && <View style={[styles.swatch, { backgroundColor: swatch, borderColor: colors.line }]} />}
        <Text style={[styles.value, { color: colors.text }]}>{value}</Text>
      </View>
    </View>
  );
}

function Round({ label, hint, disabled, onPress, colors }: { label: string; hint: string; disabled: boolean; onPress: () => void; colors: Colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint}
      disabled={disabled}
      onPress={onPress}
      style={[styles.round, { backgroundColor: colors.chip, opacity: disabled ? 0.4 : 1 }]}
    >
      <Text style={[styles.roundText, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

function Segments<T extends string>({ options, selected, onSelect, colors }: { options: { value: T; label: string }[]; selected: T; onSelect: (value: T) => void; colors: Colors }) {
  return (
    <View style={[styles.segments, { borderColor: colors.line }]}>
      {options.map((option) => {
        const on = option.value === selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onSelect(option.value)}
            style={[styles.segment, on && { backgroundColor: colors.chip }]}
          >
            <Text style={{ color: colors.text, fontWeight: on ? "700" : "400" }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingTop: Constants.statusBarHeight },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12 },
  brand: { fontSize: 22, fontWeight: "600" },
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  notice: { padding: 12, borderRadius: 12, marginBottom: 16, overflow: "hidden" },
  title: { fontSize: 30, fontWeight: "800", marginTop: 4 },
  welcome: { fontSize: 17, marginTop: 4, marginBottom: 16 },
  banner: { height: 150, borderRadius: 16 },
  promo: { fontSize: 16, marginTop: 12, marginBottom: 16 },
  card: { borderRadius: 16, marginBottom: 16 },
  cardTitle: { fontSize: 20, fontWeight: "500", marginBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  gap: { marginVertical: 12, gap: 12, justifyContent: "flex-start" },
  flex: { flex: 1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: "hidden", fontSize: 12, fontWeight: "600" },
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 12 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  roundText: { fontSize: 22, lineHeight: 26 },
  count: { width: 150, textAlign: "center", fontSize: 17, fontWeight: "500" },
  small: { fontSize: 13 },
  center: { textAlign: "center" },
  price: { fontSize: 16, marginVertical: 12 },
  bold: { fontWeight: "700" },
  checkout: { alignItems: "center", justifyContent: "center", marginTop: 4 },
  label: { fontSize: 13, marginTop: 8, marginBottom: 6 },
  segments: { flexDirection: "row", borderWidth: 1, borderRadius: 999, overflow: "hidden" },
  segment: { flex: 1, alignItems: "center", paddingVertical: 10 },
  outline: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  info: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 4 },
  valueRow: { flex: 1, flexDirection: "row", alignItems: "center" },
  value: { fontSize: 14, flexShrink: 1 },
  swatch: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, marginRight: 6 },
});
