import SwiftUI
import WebKit
import AVFoundation
import MediaPlayer
import UIKit

@main
struct GomoGieApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    var body: some Scene {
        WindowGroup { GomoGieWebView().ignoresSafeArea().preferredColorScheme(.light) }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        application.beginReceivingRemoteControlEvents()
        NativeMusicControls.shared.configureRemoteCommands()
        return true
    }
}

struct GomoGieWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let controller = WKUserContentController()
        controller.add(context.coordinator, name: "gomogieAudio")
        controller.addUserScript(WKUserScript(source: Self.audioBridge, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let configuration = WKWebViewConfiguration()
        configuration.userContentController = controller
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .audio
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 16/255, green: 32/255, blue: 45/255, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        NativeMusicControls.shared.webView = webView
        if let url = URL(string: "https://hellogomogie.com/") {
            webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
        }
        return webView
    }
    func updateUIView(_ webView: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }

    static let audioBridge = """
    (function () {
      if (window.__gomogieNativeAudioBridge) return;
      window.__gomogieNativeAudioBridge = true;
      const send = (type, media) => {
        try {
          const audio = media || document.querySelector('audio');
          const metadata = navigator.mediaSession && navigator.mediaSession.metadata;
          const title = metadata && metadata.title || document.querySelector('#musicDockTitle')?.textContent || document.title || 'GomoGie Music';
          const artist = metadata && metadata.artist || document.querySelector('#musicDockArtist')?.textContent || 'GomoGie';
          window.webkit.messageHandlers.gomogieAudio.postMessage({
            type, title, artist,
            currentTime: audio ? Number(audio.currentTime || 0) : 0,
            duration: audio && Number.isFinite(audio.duration) ? Number(audio.duration) : 0
          });
        } catch (_) {}
      };
      document.addEventListener('play', e => { if (e.target instanceof HTMLMediaElement) send('play', e.target); }, true);
      document.addEventListener('playing', e => { if (e.target instanceof HTMLMediaElement) send('play', e.target); }, true);
      document.addEventListener('pause', e => { if (e.target instanceof HTMLMediaElement) send('pause', e.target); }, true);
      document.addEventListener('timeupdate', e => { if (e.target instanceof HTMLMediaElement) send('time', e.target); }, true);
      document.addEventListener('ended', e => { if (e.target instanceof HTMLMediaElement) send('ended', e.target); }, true);
      const observer = new MutationObserver(() => {
        const audio = document.querySelector('audio');
        if (audio && !audio.__gomogieNativeObserved) {
          audio.__gomogieNativeObserved = true;
          send(audio.paused ? 'pause' : 'play', audio);
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    })();
    """
}

final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "gomogieAudio", let payload = message.body as? [String: Any] else { return }
        NativeMusicControls.shared.receive(payload)
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "https", url.host == "hellogomogie.com" || url.host?.hasSuffix(".hellogomogie.com") == true {
            decisionHandler(.allow)
        } else if navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        } else { decisionHandler(.allow) }
    }
}

final class NativeMusicControls {
    static let shared = NativeMusicControls()
    weak var webView: WKWebView?
    private var lastProgressUpdate = Date.distantPast
    private var isConfigured = false
    private init() {}

    func configureRemoteCommands() {
        guard !isConfigured else { return }
        isConfigured = true
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in self?.send("play"); return .success }
        center.pauseCommand.addTarget { [weak self] _ in self?.send("pause"); return .success }
        center.stopCommand.addTarget { [weak self] _ in self?.send("pause"); return .success }
        center.nextTrackCommand.addTarget { [weak self] _ in self?.send("next"); return .success }
        center.previousTrackCommand.addTarget { [weak self] _ in self?.send("previous"); return .success }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
            self?.send("seek", value: position)
            return .success
        }
    }

    func receive(_ payload: [String: Any]) {
        let type = payload["type"] as? String ?? ""
        if type == "play" {
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .default, options: [])
                try session.setActive(true)
            } catch { NSLog("GomoGie audio session activation failed: %@", error.localizedDescription) }
        }
        let title = payload["title"] as? String ?? "GomoGie Music"
        let artist = payload["artist"] as? String ?? "GomoGie"
        let duration = payload["duration"] as? Double ?? 0
        let elapsed = payload["currentTime"] as? Double ?? 0
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackRate: type == "play" || type == "time" ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed
        ]
        if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
        info[MPNowPlayingInfoPropertyPlaybackRate] = type == "play" || type == "time" ? 1.0 : 0.0
        if type == "close" { MPNowPlayingInfoCenter.default().nowPlayingInfo = nil; return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        if type == "time" {
            guard Date().timeIntervalSince(lastProgressUpdate) >= 1 else { return }
            lastProgressUpdate = Date()
            MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        }
    }

    private func send(_ action: String, value: Double? = nil) {
        let script: String
        switch action {
        case "play": script = "const a=document.querySelector('audio'); if(a && a.paused) a.play(); else if(!a) document.querySelector('#musicDockPlay')?.click()"
        case "pause": script = "const a=document.querySelector('audio'); if(a && !a.paused) a.pause()"
        case "next": script = "document.querySelector('#musicDockNext')?.click()"
        case "previous": script = "document.querySelector('#musicDockPrev')?.click()"
        case "seek": script = "const a=document.querySelector('audio'); if(a) a.currentTime=\(value ?? 0)"
        default: return
        }
        DispatchQueue.main.async { self.webView?.evaluateJavaScript(script) }
    }
}
