import type { PropsWithChildren } from "react";
import { KeyboardAvoidingView, Modal, Platform, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

// Native modals have their own window. Measure its safe area instead of using
// the screen underneath, and leave a visible margin around every modal.
export function ModalFrame({ children, onClose, visible = true, dark = false, keyboardAvoiding = true }: PropsWithChildren<{
  onClose: () => void;
  visible?: boolean;
  dark?: boolean;
  keyboardAvoiding?: boolean;
}>) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "portrait-upside-down", "landscape-left", "landscape-right"]}
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <GestureHandlerRootView style={styles.root}>
          <SafeAreaView edges={["top", "right", "bottom", "left"]} style={styles.safeArea}>
            <KeyboardAvoidingView
              accessibilityViewIsModal
              behavior={Platform.OS === "ios" ? "padding" : "height"}
              enabled={keyboardAvoiding}
              style={[styles.panel, { backgroundColor: dark ? "#07111D" : "#FFFFFF" }]}
              testID="pos-modal-panel"
            >
              {children}
            </KeyboardAvoidingView>
          </SafeAreaView>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1, padding: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(7,17,29,0.52)" },
  panel: { flex: 1, minHeight: 0, width: "100%", maxWidth: 900, maxHeight: "100%", borderRadius: 16, overflow: "hidden" },
});
