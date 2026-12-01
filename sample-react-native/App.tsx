// SkipUpdate React Native example (Expo): the "Shop" screen, one example of each kind of value. Every value comes
// from the generated constants in src/su.ts (skipupdate pull --react-native src/su.ts --assets assets/su-assets),
// which read them through the SDK.
//
//   EXPO_PUBLIC_SU_KEY="http://su_test_…@localhost:8788" npx expo start
//
// EXPO_PUBLIC_SU_COUNTRY=DE pretends to be in Germany; EXPO_PUBLIC_SU_VERSION and EXPO_PUBLIC_SU_BUILD replace
// app.json's version and build. Without a key the app shows its built-in values.
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { useState, type ReactNode } from "react";
import { Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SU, useSkipUpdate } from "skipupdate-react-native";
import { SU_ASSETS, SU_DEFAULTS, SUBool, SUColor, SUConst, SUEnum, SUFloat, SUImage, SUInt, SUScale, SUSize, SUString, SUURL } from "./src/su";

const app = Constants.expoConfig;

// Once, when the app starts: the built-in values at once, then the saved ones, then a download in the background.
SU.start({
  key: process.env.EXPO_PUBLIC_SU_KEY ?? "",
  defaults: SU_DEFAULTS,
  assets: SU_ASSETS, // the banner shows offline and on the first launch
  storage: AsyncStorage, // keeps the install id, the language choice and the last download
  version: process.env.EXPO_PUBLIC_SU_VERSION || app?.version,
  build: process.env.EXPO_PUBLIC_SU_BUILD || (Platform.OS === "ios" ? app?.ios?.buildNumber : app?.android?.versionCode),
  country: process.env.EXPO_PUBLIC_SU_COUNTRY || undefined,
  debugLogs: true,
});

const PRICE = 10; // one item, before PRICE_FACTOR
const LIGHT = { page: "#FFFFFF", text: "#0F172A", muted: "#64748B", line: "#E2E8F0", field: "#FFFFFF" };
const DARK = { page: "#0B1220", text: "#F1F5F9", muted: "#94A3B8", line: "#273449", field: "#0F172A" };
type Colors = typeof LIGHT;

export default function App() {
  const su = useSkipUpdate(); // re-renders this screen whenever SkipUpdate values change
  const [count, setCount] = useState(3);
  const [name, setName] = useState("Sam");
  const [refreshing, setRefreshing] = useState(false);
  const colors = su.isDark ? DARK : LIGHT;

  // The saved values load in a few milliseconds; waiting for them avoids showing the built-in ones for a moment.
  if (!su.ready) return <View style={{ flex: 1, backgroundColor: colors.page }} />;

  const max = Math.max(SUInt.MAX_ITEMS, 0);
  const items = Math.min(Math.max(count, 0), max);
  const factor = SUFloat.PRICE_FACTOR;
  const money = (amount: number) => new Intl.NumberFormat(su.language || "en", { style: "currency", currency: "USD" }).format(amount);
  const refresh = async () => {
    setRefreshing(true);
    await SU.refresh(); // never rejects: a failed request keeps the current values
    setRefreshing(false);
  };
  const text = { color: colors.text };
  const muted = { color: colors.muted };

  return (
    <View style={[styles.page, { backgroundColor: colors.page }]}>
      <StatusBar style={su.isDark ? "light" : "dark"} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />} // pull to refresh
      >
        {/* The app's name and the languages it has, from the panel. */}
        <View style={styles.bar}>
          <View style={[styles.logo, { backgroundColor: SUColor.PRIMARY }]} />
          <Text style={[styles.brand, text]}>Shop</Text>
          <View style={[styles.languages, { backgroundColor: SUColor.CARD_BACKGROUND }]}>
            {su.languages.map((tag) => {
              const on = tag === su.language;
              return (
                <Pressable
                  key={tag}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => (SU.language = tag)} // saved for the next launch; useSkipUpdate() re-renders
                  style={[styles.language, on && { backgroundColor: colors.page, ...styles.raised }]}
                >
                  <Text style={[styles.languageText, on ? text : muted]}>{tag.toUpperCase()}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* An image, with its scale. */}
        <Image
          source={SUImage.HOME_BANNER}
          resizeMode={SUScale.BANNER_SCALE}
          style={[styles.banner, { backgroundColor: SUColor.CARD_BACKGROUND }]}
          accessibilityLabel="Banner"
        />

        {/* Texts: one plain, one with a value from the app. */}
        <Text style={[styles.title, text]}>{SUString.HOME_TITLE}</Text>
        <Card>
          <TextInput
            value={name}
            onChangeText={setName}
            autoCorrect={false}
            accessibilityLabel="Name"
            style={[styles.input, { backgroundColor: colors.field, borderColor: colors.line, color: colors.text }]}
          />
          <Text style={[styles.big, text]}>{SUString.WELCOME(name.trim() || "…")}</Text>
        </Card>

        {/* Plural text, a whole number (the cart's limit) and a decimal one (the price factor). */}
        <Card>
          <View style={styles.row}>
            <Text style={[styles.big, styles.flex, text]}>{SUString.CART_COUNT(items)}</Text>
            <Round label="−" hint="Remove one" disabled={items <= 0} onPress={() => setCount(items - 1)} colors={colors} />
            <Round label="+" hint="Add one" disabled={items >= max} onPress={() => setCount(items + 1)} colors={colors} />
          </View>
          <View style={styles.dots}>
            {Array.from({ length: max }, (_, i) => (
              <View key={i} style={[styles.dot, { backgroundColor: i < items ? SUColor.PRIMARY : colors.line }]} />
            ))}
          </View>
          <View style={styles.row}>
            {factor < 1 && <Text style={[styles.was, muted]}>{money(items * PRICE)}</Text>}
            <Text style={[styles.total, text]}>{money(items * PRICE * factor)}</Text>
          </View>
          <CheckoutButton />
        </Card>

        {/* A constant text and a link. */}
        <View style={styles.links}>
          <Text style={[styles.link, muted]}>{SUConst.SUPPORT_EMAIL}</Text>
          <Text style={[styles.link, muted]}>{SUURL.TERMS_URL.replace(/^https?:\/\//, "")}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

/** A color, a choice of three styles and a flag. */
function CheckoutButton() {
  const style = SUEnum.CHECKOUT_STYLE;
  const look = {
    classic: { height: 52, borderRadius: 14, fontSize: 17, fontWeight: "600" as const },
    compact: { height: 42, borderRadius: 21, fontSize: 15, fontWeight: "600" as const },
    bold: { height: 60, borderRadius: 18, fontSize: 19, fontWeight: "800" as const },
  }[style];
  const compact = style === "compact";
  return (
    <Pressable
      accessibilityRole="button"
      style={[
        styles.checkout,
        { backgroundColor: SUColor.PRIMARY, height: look.height, borderRadius: look.borderRadius },
        compact && { alignSelf: "flex-start", paddingHorizontal: 22 },
      ]}
    >
      <Text style={{ color: "#FFFFFF", fontSize: look.fontSize, fontWeight: look.fontWeight }}>
        {SUBool.NEW_CHECKOUT ? "⚡ " : ""}
        {SUString.CHECKOUT_BUTTON}
      </Text>
    </Pressable>
  );
}

/** A size and a color: the cards' padding and background. */
function Card({ children }: { children: ReactNode }) {
  return <View style={[styles.card, { backgroundColor: SUColor.CARD_BACKGROUND, padding: SUSize.CARD_PADDING }]}>{children}</View>;
}

function Round({ label, hint, disabled, onPress, colors }: { label: string; hint: string; disabled: boolean; onPress: () => void; colors: Colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint}
      disabled={disabled}
      onPress={onPress}
      style={[styles.round, { backgroundColor: colors.field, borderColor: colors.line, opacity: disabled ? 0.35 : 1 }]}
    >
      <Text style={[styles.roundText, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingTop: Constants.statusBarHeight },
  content: { paddingHorizontal: 20, paddingBottom: 32, gap: 16 },
  bar: { flexDirection: "row", alignItems: "center", height: 52, gap: 10 },
  logo: { width: 26, height: 26, borderRadius: 8 },
  brand: { flex: 1, fontSize: 18, fontWeight: "700" },
  languages: { flexDirection: "row", padding: 3, borderRadius: 18 },
  language: { width: 42, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  languageText: { fontSize: 13, fontWeight: "600", letterSpacing: 0.4 },
  raised: { shadowColor: "#0F172A", shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  banner: { width: "100%", aspectRatio: 3, borderRadius: 18 },
  title: { fontSize: 32, fontWeight: "700", letterSpacing: -0.8, marginTop: 2 },
  card: { borderRadius: 20, gap: 14 },
  input: { height: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 },
  big: { fontSize: 22, fontWeight: "600", letterSpacing: -0.3 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  round: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  roundText: { fontSize: 20, lineHeight: 24 },
  dots: { flexDirection: "row", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  was: { fontSize: 15, textDecorationLine: "line-through" },
  total: { fontSize: 17, fontWeight: "600" },
  checkout: { alignItems: "center", justifyContent: "center" },
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 18 },
  link: { fontSize: 14 },
});
