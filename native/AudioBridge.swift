import AppKit
import ScreenCaptureKit
import CoreMedia
import Accelerate

let outputLock = NSLock()
func emit(_ event: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(event), let data = try? JSONSerialization.data(withJSONObject: event),
          var line = String(data: data, encoding: .utf8) else { return }
    line += "\n"
    outputLock.lock()
    FileHandle.standardOutput.write(Data(line.utf8))
    outputLock.unlock()
}

final class Spectrum {
    let size = 2048
    let setup: vDSP_DFT_Setup
    var window = [Float](repeating: 0, count: 2048)
    var pending = [Float]()
    var lastEmission: TimeInterval = 0

    init() {
        setup = vDSP_DFT_zop_CreateSetup(nil, 2048, .FORWARD)!
        vDSP_hann_window(&window, 2048, Int32(vDSP_HANN_NORM))
        pending.reserveCapacity(4096)
    }
    deinit { vDSP_DFT_DestroySetup(setup) }

    func analyze(_ values: [Float]) -> (Float, [Float]) {
        var rms: Float = 0
        vDSP_rmsqv(values, 1, &rms, vDSP_Length(values.count))
        var real = [Float](repeating: 0, count: size)
        let imaginary = [Float](repeating: 0, count: size)
        var outReal = real, outImaginary = real
        vDSP_vmul(values, 1, window, 1, &real, 1, vDSP_Length(size))
        vDSP_DFT_Execute(setup, real, imaginary, &outReal, &outImaginary)
        var bands = [Float](repeating: 0, count: 96)
        for index in 0..<96 {
            let first = max(1, Int(70 * pow(12000.0 / 70, Double(index) / 96) * Double(size) / 48000))
            let last = min(size / 2 - 1, max(first, Int(70 * pow(12000.0 / 70, Double(index + 1) / 96) * Double(size) / 48000)))
            var magnitude: Float = 0
            for bin in first...last {
                magnitude = max(magnitude, hypot(outReal[bin], outImaginary[bin]) / Float(size))
            }
            let db = 20 * log10(max(0.000001, magnitude))
            bands[index] = max(0, min(1, (db + 90) / 72))
        }
        return (rms, bands)
    }

    func append(_ values: UnsafeBufferPointer<Float>) {
        pending.append(contentsOf: values)
        while pending.count >= size {
            let frame = Array(pending.prefix(size))
            pending.removeFirst(size)
            let now = ProcessInfo.processInfo.systemUptime
            if now - lastEmission >= 1.0 / 30 {
                lastEmission = now
                let (rms, bands) = analyze(frame)
                emit(["type": "level", "rms": rms, "bands": bands])
            }
        }
    }
}

@available(macOS 14.0, *)
final class AudioBridge: NSObject, NSApplicationDelegate, SCContentSharingPickerObserver, SCStreamOutput, SCStreamDelegate {
    var stream: SCStream?
    var statusItem: NSStatusItem?
    var shuttingDown = false
    var connecting = false
    let spectrum = Spectrum()
    let audioQueue = DispatchQueue(label: "local.aion.audio-analysis")

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem?.button?.title = "AION"
        let menu = NSMenu()
        let stop = NSMenuItem(title: "AION 오디오 연결 종료", action: #selector(stopFromMenu), keyEquivalent: "")
        stop.target = self
        menu.addItem(stop)
        statusItem?.menu = menu

        let picker = SCContentSharingPicker.shared
        var configuration = SCContentSharingPickerConfiguration()
        configuration.allowedPickerModes = [.singleApplication]
        configuration.excludedBundleIDs = [Bundle.main.bundleIdentifier ?? "local.aion.audio-bridge"]
        configuration.allowsChangingSelectedContent = false
        picker.defaultConfiguration = configuration
        picker.add(self)
        picker.isActive = true
        emit(["type": "status", "phase": "selecting", "message": "macOS에서 음성 대화 앱을 선택해 주세요."])
        NSApp.activate(ignoringOtherApps: true)
        picker.present(using: .application)

        // Parent owns the session. Pipe closure or a stop command ends capture.
        DispatchQueue.global(qos: .utility).async { [weak self] in
            while let line = readLine() {
                if line == "stop" { break }
            }
            DispatchQueue.main.async { self?.shutdown() }
        }
    }

    @objc func stopFromMenu() { shutdown() }

    func shutdown() {
        guard !shuttingDown else { return }
        shuttingDown = true
        SCContentSharingPicker.shared.isActive = false
        Task { @MainActor in
            try? await stream?.stopCapture()
            emit(["type": "status", "phase": "stopped"])
            NSApp.terminate(nil)
        }
    }

    func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        DispatchQueue.main.async { self.shutdown() }
    }

    func contentSharingPickerStartDidFailWithError(_ error: Error) {
        emit(["type": "status", "phase": "error", "message": error.localizedDescription])
        DispatchQueue.main.async { self.shutdown() }
    }

    func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
        DispatchQueue.main.async {
            guard !self.connecting && self.stream == nil && !self.shuttingDown else { return }
            self.connecting = true
            Task { @MainActor in
                do {
                    let configuration = SCStreamConfiguration()
                    configuration.capturesAudio = true
                    configuration.sampleRate = 48000
                    configuration.channelCount = 1
                    configuration.excludesCurrentProcessAudio = true
                    configuration.width = 64
                    configuration.height = 64
                    configuration.minimumFrameInterval = CMTime(value: 1, timescale: 1)
                    configuration.showsCursor = false
                    if #available(macOS 15.0, *) { configuration.captureMicrophone = false }
                    let capture = SCStream(filter: filter, configuration: configuration, delegate: self)
                    // Only an audio output is registered. No video buffers are delivered, stored or transmitted.
                    try capture.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.audioQueue)
                    self.stream = capture
                    try await capture.startCapture()
                    guard !self.shuttingDown else { try? await capture.stopCapture(); return }
                    var source = "선택한 앱"
                    if #available(macOS 15.2, *) {
                        let names = filter.includedApplications.map { $0.applicationName }
                        if !names.isEmpty { source = names.joined(separator: ", ") }
                    }
                    emit(["type": "status", "phase": "connected", "source": source])
                } catch {
                    emit(["type": "status", "phase": "error", "message": error.localizedDescription])
                    self.shutdown()
                }
            }
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emit(["type": "status", "phase": "error", "message": error.localizedDescription])
        DispatchQueue.main.async { self.shutdown() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid, CMSampleBufferDataIsReady(sampleBuffer),
              let description = sampleBuffer.formatDescription,
              let format = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
              format.mFormatID == kAudioFormatLinearPCM, format.mBitsPerChannel == 32,
              format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mChannelsPerFrame == 1 else { return }
        var list = AudioBufferList()
        var retainedBlock: CMBlockBuffer?
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sampleBuffer,
            bufferListSizeNeededOut: nil, bufferListOut: &list, bufferListSize: MemoryLayout<AudioBufferList>.size,
            blockBufferAllocator: kCFAllocatorDefault, blockBufferMemoryAllocator: kCFAllocatorDefault,
            flags: 0, blockBufferOut: &retainedBlock)
        guard status == noErr, let data = list.mBuffers.mData else { return }
        let count = Int(list.mBuffers.mDataByteSize) / MemoryLayout<Float>.size
        let values = UnsafeBufferPointer(start: data.assumingMemoryBound(to: Float.self), count: count)
        withExtendedLifetime(retainedBlock) { spectrum.append(values) }
    }
}

if CommandLine.arguments.contains("--self-test") {
    let analyzer = Spectrum()
    let silence = analyzer.analyze([Float](repeating: 0, count: 2048))
    let step: Double = 2.0 * Double.pi * 1000.0 / 48000.0
    let wave: [Float] = (0..<2048).map { index in Float(0.2 * sin(Double(index) * step)) }
    let tone = analyzer.analyze(wave)
    let maxBin = tone.1.enumerated().max(by: { $0.element < $1.element })!.offset
    let ok = silence.0 == 0 && silence.1.allSatisfy { $0 == 0 } && tone.0 > 0.13 && tone.0 < 0.15 && maxBin >= 45 && maxBin <= 53
    emit(["type": "self-test", "ok": ok, "silenceRms": silence.0, "toneRms": tone.0, "peakBand": maxBin, "bandCount": tone.1.count])
    exit(ok ? 0 : 1)
}
if #available(macOS 14.0, *) {
    let app = NSApplication.shared
    let delegate = AudioBridge()
    app.delegate = delegate
    app.run()
    withExtendedLifetime(delegate) {}
} else {
    emit(["type": "status", "phase": "error", "message": "macOS 14 이상이 필요합니다."])
    exit(1)
}
