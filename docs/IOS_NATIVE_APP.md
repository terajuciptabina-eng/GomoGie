# GomoGie native iOS app

## Why a native target exists

The production website remains at https://hellogomogie.com/. The Home Screen PWA uses standalone WebKit execution and cannot provide the same guaranteed background-audio execution contract as a native iOS playback app. The native target is a thin iOS shell around the existing web product; it does not fork the Music queue or create another catalogue/player.

## Background audio design

- The web Music engine remains the source of truth for current track, queue, playlist, shuffle, repeat and Listen Together permissions.
- The native shell enables the iOS audio background mode and activates AVAudioSession with the playback category only after an actual media play event.
- A WKWebView bridge mirrors current media metadata and playback progress to MPNowPlayingInfoCenter.
- MPRemoteCommandCenter sends Play/Pause/Stop/Next/Previous/seek commands back to the existing web Mini Player controls.
- Only HTTPS content on hellogomogie.com and its subdomains remains in the in-app web view; external links open in the system browser.

## Current scope and limitations

This first native shell is a playback integration foundation. It loads the production web app and supports direct HTML audio streams. It does not claim that YouTube iframe playback can run in the background. Real-device validation is required for audio interruptions, lock screen controls, playlist transitions and Listen Together host/listener permissions.

## Build

Open native/ios/GomoGie.xcodeproj in Xcode, select the GomoGie scheme, choose an iPhone simulator or connected iPhone, then build. A local free Apple ID can be used for personal device testing from Xcode; App Store/TestFlight distribution requires the appropriate Apple Developer signing and provisioning.

GitHub Actions builds an unsigned iOS Simulator target. It does not sign or distribute an installable iPhone app.

## First device test

1. Install and launch the native GomoGie target.
2. Sign in and play a direct audio track from a GomoGie playlist.
3. Switch to another app, return to Home Screen and lock the device.
4. Verify uninterrupted audio and Lock Screen title/artist/position.
5. Test Play/Pause, Next/Previous and seek.
6. Test a playlist transition while the app remains backgrounded.
7. Confirm Listen Together listeners cannot control the host queue.
