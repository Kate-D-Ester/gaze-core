import { memo, useMemo } from "react"
import { StyleSheet, View } from "react-native"
import { WebView } from "@expo/dom-webview"

/** Render the same MJPEG endpoint consumed by remote viewers. */
export const MjpegPreview = memo(function MjpegPreview({ url }: { url: string }) {
  const source = useMemo(() => {
    const escapedUrl = JSON.stringify(url).replace(/</g, "\\u003c")
    const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>html,body{padding:0;margin:0;width:100%;height:100%;background:#070c0a;overflow:hidden}img{width:100%;height:100%;object-fit:contain}</style><img id="feed" alt=""><script>document.getElementById('feed').src=${escapedUrl}</script>`
    return { uri: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` }
  }, [url])
  return <View style={styles.frame} accessibilityLabel="Live camera preview">
    <WebView source={source} style={styles.web} containerStyle={styles.web} scrollEnabled={false} originWhitelist={["*"]} />
  </View>
})

const styles = StyleSheet.create({
  frame: { height: 210, marginHorizontal: 16, marginTop: 14, borderRadius: 12, overflow: "hidden", backgroundColor: "#070c0a" },
  web: { flex: 1, backgroundColor: "#070c0a" },
})
