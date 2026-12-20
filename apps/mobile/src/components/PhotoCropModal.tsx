import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { PickedMediaFile } from "../lib/media-capture";
import {
  clampOffset,
  coverScale,
  cropHtml,
  pixelCropFromLayout,
  readPhotoBase64,
  writeCroppedPhotoFile,
} from "../lib/photo-crop";
import { colors } from "../theme/colors";

type Props = {
  visible: boolean;
  file: PickedMediaFile | null;
  title: string;
  hint: string;
  zoomLabel: string;
  useOriginalLabel: string;
  useCroppedLabel: string;
  cancelLabel: string;
  loadErrorLabel: string;
  exportErrorLabel: string;
  onCancel: () => void;
  onConfirm: (file: PickedMediaFile) => void;
};

export function PhotoCropModal({
  visible,
  file,
  title,
  hint,
  zoomLabel,
  useOriginalLabel,
  useCroppedLabel,
  cancelLabel,
  loadErrorLabel,
  exportErrorLabel,
  onCancel,
  onConfirm,
}: Props) {
  const insets = useSafeAreaInsets();
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [cropSize, setCropSize] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [cropRequest, setCropRequest] = useState<{
    html: string;
    name: string;
  } | null>(null);
  const dragStart = useRef({ x: 0, y: 0 });
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  useEffect(() => {
    if (!visible || !file) {
      setImageSize(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setError(null);
      setProcessing(false);
      setCropRequest(null);
      return;
    }

    let cancelled = false;
    Image.getSize(
      file.uri,
      (width, height) => {
        if (!cancelled) setImageSize({ width, height });
      },
      () => {
        if (!cancelled) setError(loadErrorLabel);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [visible, file, loadErrorLabel]);

  const displayed = useMemo(() => {
    if (!imageSize || cropSize <= 0) return null;
    const scale = coverScale(imageSize.width, imageSize.height, cropSize) * zoom;
    return {
      width: imageSize.width * scale,
      height: imageSize.height * scale,
      scale,
    };
  }, [cropSize, imageSize, zoom]);

  useEffect(() => {
    if (!displayed || cropSize <= 0) return;
    setOffset((current) => ({
      x: clampOffset(current.x, displayed.width, cropSize),
      y: clampOffset(current.y, displayed.height, cropSize),
    }));
  }, [cropSize, displayed]);

  useEffect(() => {
    if (!displayed || cropSize <= 0 || !imageSize) return;
    const centeredX = (cropSize - displayed.width) / 2;
    const topAlignedY = displayed.height > cropSize ? 0 : (cropSize - displayed.height) / 2;
    setOffset({
      x: clampOffset(centeredX, displayed.width, cropSize),
      y: clampOffset(topAlignedY, displayed.height, cropSize),
    });
  }, [cropSize, displayed?.width, displayed?.height, imageSize, zoom]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStart.current = offsetRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          if (!displayed || cropSize <= 0) return;
          setOffset({
            x: clampOffset(dragStart.current.x + gesture.dx, displayed.width, cropSize),
            y: clampOffset(dragStart.current.y + gesture.dy, displayed.height, cropSize),
          });
        },
      }),
    [cropSize, displayed],
  );

  async function handleUseOriginal() {
    if (!file) return;
    onConfirm(file);
  }

  async function handleUseCropped() {
    if (!file || !imageSize || cropSize <= 0) return;
    setProcessing(true);
    setError(null);
    try {
      const crop = pixelCropFromLayout({
        imageWidth: imageSize.width,
        imageHeight: imageSize.height,
        cropSize,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
      });
      const base64 = await readPhotoBase64(file.uri);
      setCropRequest({
        html: cropHtml({
          base64,
          mimeType:
            file.type === "image/png" || file.type === "image/webp"
              ? file.type
              : "image/jpeg",
          crop,
        }),
        name: file.name,
      });
    } catch {
      setProcessing(false);
      setError(exportErrorLabel);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <View
        style={[
          styles.root,
          { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 },
        ]}
      >
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.hint}>{hint}</Text>

        <View
          style={styles.cropStage}
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            setCropSize(Math.floor(Math.min(width, height)));
          }}
        >
          {file && displayed && cropSize > 0 ? (
            <View
              style={[styles.cropBox, { width: cropSize, height: cropSize }]}
              {...panResponder.panHandlers}
            >
              <Image
                source={{ uri: file.uri }}
                style={{
                  position: "absolute",
                  width: displayed.width,
                  height: displayed.height,
                  left: offset.x,
                  top: offset.y,
                }}
              />
            </View>
          ) : (
            <ActivityIndicator color={colors.white} />
          )}
        </View>

        <Text style={styles.zoomLabel}>{zoomLabel}</Text>
        <View style={styles.zoomRow}>
          <Pressable
            style={styles.zoomButton}
            onPress={() => setZoom((current) => Math.max(1, Number((current - 0.1).toFixed(2))))}
          >
            <Text style={styles.zoomButtonText}>−</Text>
          </Pressable>
          <Text style={styles.zoomValue}>{zoom.toFixed(1)}×</Text>
          <Pressable
            style={styles.zoomButton}
            onPress={() => setZoom((current) => Math.min(3, Number((current + 0.1).toFixed(2))))}
          >
            <Text style={styles.zoomButtonText}>+</Text>
          </Pressable>
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          style={[styles.primaryButton, processing && styles.disabled]}
          disabled={processing || !file || !imageSize}
          onPress={() => void handleUseCropped()}
        >
          <Text style={styles.primaryText}>
            {processing ? "…" : useCroppedLabel}
          </Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          disabled={processing || !file}
          onPress={() => void handleUseOriginal()}
        >
          <Text style={styles.secondaryText}>{useOriginalLabel}</Text>
        </Pressable>
        <Pressable disabled={processing} onPress={onCancel}>
          <Text style={styles.cancelText}>{cancelLabel}</Text>
        </Pressable>

        {cropRequest ? (
          <WebView
            originWhitelist={["*"]}
            source={{ html: cropRequest.html }}
            style={styles.hiddenWebView}
            onMessage={(event) => {
              const data = event.nativeEvent.data;
              if (!data || data === "error") {
                setProcessing(false);
                setCropRequest(null);
                setError(exportErrorLabel);
                return;
              }
              void writeCroppedPhotoFile(data, cropRequest.name)
                .then((cropped) => {
                  setCropRequest(null);
                  setProcessing(false);
                  onConfirm(cropped);
                })
                .catch(() => {
                  setCropRequest(null);
                  setProcessing(false);
                  setError(exportErrorLabel);
                });
            }}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.zinc900,
    paddingHorizontal: 20,
    gap: 10,
  },
  title: {
    color: colors.white,
    fontSize: 20,
    fontWeight: "700",
    textAlign: "center",
  },
  hint: {
    color: "#e4e4e7",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  cropStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cropBox: {
    overflow: "hidden",
    backgroundColor: "#18181b",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#3f3f46",
  },
  zoomLabel: {
    color: "#e4e4e7",
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  zoomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
  },
  zoomButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomButtonText: {
    color: colors.white,
    fontSize: 22,
    fontWeight: "700",
  },
  zoomValue: {
    color: colors.white,
    fontSize: 16,
    fontWeight: "700",
    minWidth: 48,
    textAlign: "center",
  },
  error: {
    color: "#fecaca",
    textAlign: "center",
  },
  primaryButton: {
    borderRadius: 999,
    backgroundColor: colors.rose800,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryText: {
    color: colors.white,
    fontWeight: "700",
    fontSize: 16,
  },
  secondaryButton: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.white,
    paddingVertical: 12,
    alignItems: "center",
  },
  secondaryText: {
    color: colors.white,
    fontWeight: "700",
    fontSize: 15,
  },
  cancelText: {
    color: "#a1a1aa",
    fontWeight: "600",
    fontSize: 15,
    textAlign: "center",
    paddingVertical: 8,
  },
  disabled: {
    opacity: 0.6,
  },
  hiddenWebView: {
    position: "absolute",
    width: 1,
    height: 1,
    opacity: 0,
  },
});
