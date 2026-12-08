import SwiftUI
import WebKit
import AVFoundation
import MediaPlayer
import UIKit

@main
struct GomoGieApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    var body: some Scene {
        // Keep the WKWebView inside the device's safe area. The web app owns its
        // responsive layout and must not render the global header under the status bar
        // or the bottom navigation under the Home Indicator.
        WindowGroup { GomoGieWebView().preferredColorScheme(.light) }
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
        context.coordinator.webView = webView
        context.coordinator.installApplicationLifecycleObserver()
        // WebRTC camera/microphone capture in WKWebView requires the UI delegate
        // permission callback. Without it, getUserMedia() can report that calling
        // is unsupported even though the device and WebKit support WebRTC.
        webView.uiDelegate = context.coordinator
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
      const readMusicState = () => {
        let current = null, role = '', position = null, audio = null, metadata = null;
        try { current = typeof musicCurrent !== 'undefined' ? musicCurrent : null; } catch (_) {}
        try { role = typeof listenTogetherRole !== 'undefined' ? listenTogetherRole : ''; } catch (_) {}
        try { position = typeof getMusicSessionPosition === 'function' ? getMusicSessionPosition() : null; } catch (_) {}
        try { audio = current && current.mediaType === 'video'
          ? (typeof musicDock !== 'undefined' ? musicDock?.querySelector('#musicDockVideo') : null)
          : (typeof musicAudio !== 'undefined' ? musicAudio : null); } catch (_) {}
        try { metadata = navigator.mediaSession?.metadata || null; } catch (_) {}
        const playbackState = navigator.mediaSession?.playbackState || 'none';
        const currentTime = Number(position?.currentTime ?? audio?.currentTime ?? 0);
        const duration = Number(position?.duration ?? audio?.duration ?? 0);
        return {
          current, role, audio, metadata, playbackState,
          title: current?.title || metadata?.title || 'GomoGie Music',
          artist: current?.artist || metadata?.artist || 'GomoGie',
          artwork: current?.art || metadata?.artwork?.[0]?.src || '',
          currentTime: Number.isFinite(currentTime) ? currentTime : 0,
          duration: Number.isFinite(duration) ? duration : 0,
          isPlaying: playbackState === 'playing' || !!(audio && !audio.paused && !audio.ended)
        };
      };
      const send = (type) => {
        try {
          const state = readMusicState();
          window.webkit.messageHandlers.gomogieAudio.postMessage({
            type, title: state.title, artist: state.artist, artwork: state.artwork,
            currentTime: state.currentTime, duration: state.duration, isPlaying: state.isPlaying,
            hasActiveTrack: !!state.current, canControlPlayback: !!state.current && state.role !== 'listener',
            mediaType: state.current?.mediaType || 'audio', source: state.current?.source || ''
          });
        } catch (error) {
          console.error('GomoGie native audio bridge update failed', error);
        }
      };
      const observeMedia = media => {
        if (!media || media.__gomogieNativeObserved) return;
        media.__gomogieNativeObserved = true;
        ['play', 'playing', 'pause', 'timeupdate', 'durationchange', 'ended', 'emptied'].forEach(name => {
          media.addEventListener(name, () => {
            const type = name === 'pause' || name === 'ended' || name === 'emptied' ? 'pause' :
              name === 'timeupdate' || name === 'durationchange' ? 'time' : 'play';
            send(type);
          });
        });
      };
      const nativeActionHandlers = Object.create(null);
      const installMediaSessionCapture = () => {
        if (!navigator.mediaSession || navigator.mediaSession.__gomogieCaptureInstalled) return;
        const session = navigator.mediaSession;
        const original = session.setActionHandler;
        if (typeof original !== 'function') return;
        try {
          Object.defineProperty(session, 'setActionHandler', {
            configurable: true,
            value: function (action, handler) {
              if (typeof handler === 'function') nativeActionHandlers[action] = handler;
              else delete nativeActionHandlers[action];
              return original.call(this, action, handler);
            }
          });
          Object.defineProperty(session, '__gomogieCaptureInstalled', { value: true });
        } catch (error) {
          console.error('GomoGie Media Session handler capture unavailable', error);
        }
      };
      window.__gomogieNativeRemoteCommand = payload => {
        if (!payload || typeof payload.action !== 'string') return false;
        const state = readMusicState();
        if (!state.current || state.role === 'listener') return false;
        const names = { play: 'play', pause: 'pause', next: 'nexttrack', previous: 'previoustrack', seek: 'seekto' };
        const name = names[payload.action];
        const handler = name && nativeActionHandlers[name];
        if (typeof handler !== 'function') return false;
        const event = name === 'seekto' ? { seekTime: Number(payload.value), fastSeek: false } : {};
        if (name === 'seekto' && !Number.isFinite(event.seekTime)) return false;
        try { handler(event); return true; }
        catch (error) { console.error('GomoGie native remote command failed', error); return false; }
      };
      const scan = () => {
        document.querySelectorAll('audio, video').forEach(observeMedia);
        installMediaSessionCapture();
        send('state');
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

final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    weak var webView: WKWebView?
    private var appActiveObserver: NSObjectProtocol?
    func installApplicationLifecycleObserver() {
        guard appActiveObserver == nil else { return }
        appActiveObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, let webView = self.webView else { return }
            NativeMusicControls.shared.resumeConferenceAudioSession()
            webView.evaluateJavaScript("window.gomogieConferenceResume && window.gomogieConferenceResume();") { _, error in
                if let error { NSLog("GomoGie Conference foreground recovery failed: %@", error.localizedDescription) }
            }
        }
    }
    deinit { if let appActiveObserver { NotificationCenter.default.removeObserver(appActiveObserver) } }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "gomogieAudio", let payload = message.body as? [String: Any] else { return }
        NativeMusicControls.shared.receive(payload)
    }

    // Allow WebRTC capture only for GomoGie's HTTPS origin. Returning .prompt
    // lets WebKit and iOS present their normal per-site / OS camera-microphone
    // consent flow; untrusted frames are denied rather than silently granted.
    @available(iOS 15.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        let host = origin.host.lowercased()
        let isTrustedHost = host == "hellogomogie.com" || host.hasSuffix(".hellogomogie.com")
        let isSecureOrigin = origin.protocol.lowercased() == "https"
        guard isTrustedHost, isSecureOrigin else {
            decisionHandler(.deny)
            return
        }

        // WKWebView WebRTC capture shares the app's AVAudioSession. The music
        // player configures .playback, which is output-only; switch to a
        // communication-capable session before prompting for camera/mic access.
        // Do not use .defaultToSpeaker: calls should retain the normal receiver
        // route unless the user explicitly enables speaker in the web UI.
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth])
            try session.setActive(true)
        } catch {
            NSLog("GomoGie Conference audio session setup failed: %@", error.localizedDescription)
        }
        decisionHandler(.prompt)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }

        // Embedded players (including YouTube) navigate inside cross-origin
        // HTTPS iframes. Keep those subframes available while continuing to
        // restrict top-level navigation to GomoGie's trusted web origin.
        if navigationAction.targetFrame?.isMainFrame == false {
            decisionHandler(url.scheme == "https" ? .allow : .cancel)
            return
        }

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
    // WKScriptMessageHandler callbacks arrive on the main thread. Serialize
    // AVAudioSession configuration/activation away from the UI thread and
    // avoid re-activating it for every MutationObserver state update.
    private let audioSessionQueue = DispatchQueue(label: "com.terajuciptabina.gomogie.audio-session", qos: .userInitiated)
    private var audioSessionActivationRequested = false
    private var conferenceActive = false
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
        center.nextTrackCommand.addTarget { [weak self] _ in self?.send("next") ?? .commandFailed }
        center.previousTrackCommand.addTarget { [weak self] _ in self?.send("previous") ?? .commandFailed }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
            return self?.send("seek", value: position) ?? .commandFailed
        }
        center.playCommand.isEnabled = false
        center.pauseCommand.isEnabled = false
        center.nextTrackCommand.isEnabled = false
        center.previousTrackCommand.isEnabled = false
        center.changePlaybackPositionCommand.isEnabled = false
        updateCommandAvailability()
    }

    func resumeConferenceAudioSession() {
        guard conferenceActive else { return }
        audioSessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth])
                try session.setActive(true)
            } catch { NSLog("GomoGie Conference audio session resume failed: %@", error.localizedDescription) }
        }
    }
    func receive(_ payload: [String: Any]) {
        let type = payload["type"] as? String ?? "state"
        hasActiveTrack = payload["hasActiveTrack"] as? Bool ?? (payload["hasTrack"] as? Bool ?? hasActiveTrack)
        isPlaying = payload["isPlaying"] as? Bool ?? (type == "play" ? true : type == "pause" ? false : isPlaying)
        // The bridge reports the authoritative room role from the existing
        // Music Engine. Missing permission state fails closed.
        canControlPlayback = payload["canControlPlayback"] as? Bool ?? false

        if type == "conference-state" {
            let active = payload["active"] as? Bool ?? false
            conferenceActive = active
            audioSessionQueue.async { [weak self] in
                guard let self else { return }
                let session = AVAudioSession.sharedInstance()
                do {
                    if active {
                        try session.setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth])
                        try session.setActive(true)
                    } else if self.isPlaying && self.hasActiveTrack {
                        try session.setCategory(.playback, mode: .default, options: [])
                        try session.setActive(true)
                    } else {
                        try session.setActive(false, options: .notifyOthersOnDeactivation)
                    }
                    DispatchQueue.main.async { self.audioSessionActivationRequested = !active && self.isPlaying && self.hasActiveTrack }
                } catch { NSLog("GomoGie Conference audio session transition failed: %@", error.localizedDescription) }
            }
            return
        }

        if (type == "play" || (type == "state" && isPlaying)), !conferenceActive, !audioSessionActivationRequested {
            audioSessionActivationRequested = true
            audioSessionQueue.async { [weak self] in
                guard let self, !self.conferenceActive else { return }
                let session = AVAudioSession.sharedInstance()
                do {
                    try session.setCategory(.playback, mode: .default, options: [])
                    try session.setActive(true)
                } catch {
                    NSLog("GomoGie audio session activation failed: %@", error.localizedDescription)
                    DispatchQueue.main.async {
                        self?.audioSessionActivationRequested = false
                    }
                }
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
            let artwork = data.flatMap(UIImage.init(data:)).map { image in
                MPMediaItemArtwork(boundsSize: image.size) { _ in image }
            }
            DispatchQueue.main.async { completion(artwork) }
        }.resume()
    }

    @discardableResult
    private func send(_ action: String, value: Double? = nil) -> MPRemoteCommandHandlerStatus {
        guard hasActiveTrack, canControlPlayback, let webView else { return .commandFailed }
        let payload: [String: Any] = ["action": action, "value": value as Any? ?? NSNull()]
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return .commandFailed }
        let script = "window.__gomogieNativeRemoteCommand && window.__gomogieNativeRemoteCommand(\(json));";
        DispatchQueue.main.async { webView.evaluateJavaScript(script) }
        return .success
    }

    private func updateCommandAvailability() {
        let center = MPRemoteCommandCenter.shared()
        let enabled = hasActiveTrack && canControlPlayback
        center.playCommand.isEnabled = enabled
        center.pauseCommand.isEnabled = enabled
        center.nextTrackCommand.isEnabled = enabled
        center.previousTrackCommand.isEnabled = enabled
        center.changePlaybackPositionCommand.isEnabled = enabled
    }
}
