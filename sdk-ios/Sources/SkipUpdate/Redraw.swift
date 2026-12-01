import Foundation
#if canImport(Observation)
import Observation
#endif

/// SwiftUI redraws by itself on iOS 17 and later (macOS 14): every value read (`SUString.HOME_TITLE`, `SU.shared.color(…)`,
/// …) is recorded with the Observation framework, and new values are announced to it, so a view that showed the old
/// values draws again. No `@ObservedObject` needed. On iOS 15 and 16, `objectWillChange` does the job: views there
/// still need `@ObservedObject private var su = SU.shared`. Compare Redraw.kt on Android.
protocol ReadTracker: AnyObject, Sendable {
    /// A value was read. Any thread.
    func read()
    /// Values change in `body`. Main thread, with `objectWillChange`.
    func change(_ body: () -> Void)
}

enum Redraw {
    /// The Observation tracker where the framework is there, else nil.
    static func makeTracker() -> ReadTracker? {
        #if canImport(Observation)
        if #available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *) { return ObservationTracker() }
        #endif
        return nil
    }
}

#if canImport(Observation)
/// What `@Observable` makes, by hand: the registrar records reads of `values` and tells the views that read it when it
/// changes. Nothing is stored, so reads on any thread are safe (the registrar has its own lock).
@available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *)
final class ObservationTracker: Observable, ReadTracker, @unchecked Sendable {
    private let registrar = ObservationRegistrar()

    /// Stands for all of SkipUpdate's values: views depend on it.
    private var values: Int { 0 }

    func read() {
        registrar.access(self, keyPath: \.values)
    }

    func change(_ body: () -> Void) {
        registrar.withMutation(of: self, keyPath: \.values, body)
    }
}
#endif
