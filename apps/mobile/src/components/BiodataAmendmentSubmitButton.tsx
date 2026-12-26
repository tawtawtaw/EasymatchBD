import { Pressable, StyleSheet, Text } from "react-native";
import { colors } from "../theme/colors";

export function BiodataAmendmentSubmitButton({
  visible,
  label,
  disabled,
  onPress,
}: {
  visible: boolean;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  if (!visible) return null;

  return (
    <Pressable
      style={[styles.button, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    marginTop: 12,
    marginBottom: 8,
    borderRadius: 999,
    backgroundColor: colors.rose800,
    paddingVertical: 14,
    alignItems: "center",
  },
  label: {
    color: colors.white,
    fontSize: 16,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.6,
  },
});
