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

    // Expose a narrow command adapter that invokes the exact web Media Session
    // handlers registered by setupMusicMediaSession(). Keep queue, permissions
    // and media implementation owned by the web Music Engine.
    static let audioBridge = """
    (function () {
      if (window.__gomogieNativeAudioBridge) return;
      window.__gomogieNativeAudioBridge = true;
      const send = (type, media) => {
        try {
          const current = window.musicCurrent || null;
          const audio = media || (current && current.mediaType === 'video'
            ? document.querySelector('#musicDockVideo')
            : document.querySelector('audio'));
          const dockSession = document.querySelector('#musicDockSession')?.textContent || '';
          const miniSession = document.querySelector('#musicMiniSession')?.textContent || '';
          const role = window.listenTogetherRole || '';
          const listener = role === 'listener' || /\\bLISTENER\\b/i.test(dockSession + ' ' + miniSession);
          const metadata = navigator.mediaSession && navigator.mediaSession.metadata;
          const title = metadata && metadata.title || current && current.title ||
            document.querySelector('#musicDockTitle')?.textContent || document.title || 'GomoGie Music';
          const artist = metadata && metadata.artist || current && current.artist ||
            document.querySelector('#musicDockArtist')?.textContent || 'GomoGie';
          const artwork = current && current.art ||
            metadata && metadata.artwork && metadata.artwork[0] && metadata.artwork[0].src || '';
          const duration = audio && Number.isFinite(audio.duration) ? Number(audio.duration) :
            Number(current && current.duration || 0);
          const currentTime = audio ? Number(audio.currentTime || 0) : 0;
          const role = window.listenTogetherRole;
          const listener = role === 'listener' ||
            document.querySelector('#musicDockSession')?.textContent?.includes('LISTENER') === true ||
            document.querySelector('#musicMiniSession')?.textContent?.includes('LISTENER') === true;
          const active = !!current;
          const playback = navigator.mediaSession && navigator.mediaSession.playbackState;
          const isPlaying = (type === 'play' || type === 'time') && !!(audio && !audio.paused) ||
            (type === 'state' && playback === 'playing');
          window.webkit.messageHandlers.gomogieAudio.postMessage({
            type, title, artist, artwork, currentTime, duration, isPlaying,
            hasActiveTrack: active, canControlPlayback: !!current && !listener,
            mediaType: current && current.mediaType || 'audio',
            source: current && current.source || ''
          });
        } catch (_) {}
      };
      const observeMedia = media => {
        if (!media || media.__gomogieNativeObserved) return;
        media.__gomogieNativeObserved = true;
        ['play', 'playing', 'pause', 'timeupdate', 'durationchange', 'ended', 'emptied'].forEach(name => {
          media.addEventListener(name, () => {
            const type = name === 'pause' || name === 'ended' || name === 'emptied' ? 'pause' :
              name === 'timeupdate' || name === 'durationchange' ? 'time' : 'play';
            send(type, media);
          });
        });
      };
      const scan = () => {
        document.querySelectorAll('audio, video').forEach(observeMedia);
        send('state');
      };
      window.__gomogieNativeRemoteCommand = payload => {
        if (!payload || typeof payload.action !== 'string') return false;
        const action = payload.action;
        if (window.listenTogetherRole === 'listener') return false;
        const mediaSession = navigator.mediaSession;
        if (!mediaSession) return false;
        const handlers = {
          play: () => mediaSession.setActionHandler && mediaSession.setActionHandler('play', undefined),
          pause: 'pause',
          stop: 'stop',
          next: 'nexttrack',
          previous: 'previoustrack',
          seek: 'seekto'
        };
        const mediaAction = handlers[action];
        if (!mediaAction) return false;
        // Native command requests are re-dispatched as the same action event
        // by invoking the currently registered handler captured below.
        const handler = window.__gomogieMediaSessionHandlers && window.__gomogieMediaSessionHandlers[mediaAction === 'play' ? 'play' : mediaAction];
        if (typeof handler !== 'function') return false;
        const detail = action === 'seek' ? { seekTime: Number(payload.value) } : {};
        try { handler(detail); return true; } catch (_) { return false; }
      };
      const observer = new MutationObserver(scan);
      const start = () => {
        scan();
        observer.observe(document.documentElement, { childList: true, subtree: true });
        if (navigator.mediaSession) {
          const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator.mediaSession), 'metadata');
          if (descriptor && descriptor.set && descriptor.get) {
            try {
              Object.defineProperty(navigator.mediaSession, 'metadata', {
                configurable: true,
                get() { return descriptor.get.call(this); },
                set(value) { descriptor.set.call(this, value); send('state'); }
              });
            } catch (_) {}
          }
        }
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
      else start();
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
        let isTrustedHost = url.host == "hellogomogie.com" || url.host?.hasSuffix(".hellogomogie.com") == true
        if url.scheme == "https", isTrustedHost {
            decisionHandler(.allow)
        } else if navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        } else {
            decisionHandler(.cancel)
        }
    }
}

final class NativeMusicControls {
    static let shared = NativeMusicControls()
    weak var webView: WKWebView?
    private var lastProgressUpdate = Date.distantPast
    private var isConfigured = false
    private var hasActiveTrack = false
    private var isPlaying = false
    private var canControlPlayback = true
    private init() {}

    func configureRemoteCommands() {
        guard !isConfigured else { return }
        isConfigured = true
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in self?.send("play") ?? .commandFailed }
        center.pauseCommand.addTarget { [weak self] _ in self?.send("pause") ?? .commandFailed }
        center.stopCommand.addTarget { [weak self] _ in self?.send("stop") ?? .commandFailed }
        center.nextTrackCommand.addTarget { [weak self] _ in self?.send("next") ?? .commandFailed }
        center.previousTrackCommand.addTarget { [weak self] _ in self?.send("previous") ?? .commandFailed }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
            return self?.send("seek", value: position) ?? .commandFailed
        }
        center.playCommand.isEnabled = false
        center.pauseCommand.isEnabled = false
        center.stopCommand.isEnabled = false
        center.nextTrackCommand.isEnabled = false
        center.previousTrackCommand.isEnabled = false
        center.changePlaybackPositionCommand.isEnabled = false
        updateCommandAvailability()
    }

    func receive(_ payload: [String: Any]) {
        let type = payload["type"] as? String ?? "state"
        hasActiveTrack = payload["hasActiveTrack"] as? Bool ?? (payload["hasTrack"] as? Bool ?? hasActiveTrack)
        isPlaying = payload["isPlaying"] as? Bool ?? (type == "play" ? true : type == "pause" ? false : isPlaying)
        // The bridge reports the authoritative room role from the existing
        // Music Engine. Missing permission state fails closed.
        canControlPlayback = payload["canControlPlayback"] as? Bool ?? false

        if type == "play" || (type == "state" && isPlaying) {
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .default, options: [])
                try session.setActive(true)
            } catch {
                NSLog("GomoGie audio session activation failed: %@", error.localizedDescription)
            }
        }

        if type == "close" || !hasActiveTrack {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            hasActiveTrack = false
            isPlaying = false
            updateCommandAvailability()
            return
        }

        let title = payload["title"] as? String ?? "GomoGie Music"
        let artist = payload["artist"] as? String ?? "GomoGie"
        let duration = payload["duration"] as? Double ?? 0
        let elapsed = payload["currentTime"] as? Double ?? 0
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: "GomoGie",
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed
        ]
        if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let artworkURL = payload["artwork"] as? String, let url = URL(string: artworkURL), url.scheme == "https" {
            loadArtwork(url) { artwork in
                var updated = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? info
                updated[MPMediaItemPropertyArtwork] = artwork
                MPNowPlayingInfoCenter.default().nowPlayingInfo = updated
            }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        if type == "time" {
            guard Date().timeIntervalSince(lastProgressUpdate) >= 1 else { return }
            lastProgressUpdate = Date()
        }
        updateCommandAvailability()
    }

    private func loadArtwork(_ url: URL, completion: @escaping (MPMediaItemArtwork?) -> Void) {
        URLSession.shared.dataTask(with: url) { data, _, _ in
            let artwork = data.flatMap(UIImage.init(data:)).map {
                MPMediaItemArtwork(boundsSize: $0.size) { _ in $0 }
            }
            DispatchQueue.main.async { completion(artwork) }
        }.resume()
    }

    @discardableResult
    private func send(_ action: String, value: Double? = nil) -> MPRemoteCommandHandlerStatus {
        guard hasActiveTrack, canControlPlayback else { return .commandFailed }
        let payload: [String: Any] = ["action": action, "value": value as Any? ?? NSNull()]
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return .commandFailed }
        let script = "window.__gomogieNativeRemoteCommand && window.__gomogieNativeRemoteCommand(\\(json));"
        guard let webView else { return .commandFailed }
        DispatchQueue.main.async { webView.evaluateJavaScript(script) }
        return .success
    }

    private func updateCommandAvailability() {
        let center = MPRemoteCommandCenter.shared()
        let enabled = hasActiveTrack && canControlPlayback
        center.playCommand.isEnabled = enabled
        center.pauseCommand.isEnabled = enabled
        center.stopCommand.isEnabled = enabled
        center.nextTrackCommand.isEnabled = enabled
        center.previousTrackCommand.isEnabled = enabled
        center.changePlaybackPositionCommand.isEnabled = enabled
    }
}
