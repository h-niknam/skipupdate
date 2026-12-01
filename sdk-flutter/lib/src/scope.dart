import 'dart:async';

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'su.dart';

/// Starts SkipUpdate and rebuilds the whole app when its values change (a download, the language, light/dark),
/// keeping every widget's state. Put it at the top, around MaterialApp or CupertinoApp:
///
/// ```dart
/// runApp(const SkipUpdateScope(start: startSkipUpdate, child: ShopApp()));
/// ```
///
/// `startSkipUpdate` comes from the lib/su.dart that `dart run skipupdate` makes. Then any widget can read
/// `SUString.HOME_TITLE` and friends in build() and stays up to date. Changes are rare (a new release, the user
/// picking a language), so rebuilding everything is cheap. For finer control, use
/// `ListenableBuilder(listenable: SU.changes, …)` instead.
class SkipUpdateScope extends StatefulWidget {
  const SkipUpdateScope({super.key, this.start, required this.child});

  /// Starts SkipUpdate: `startSkipUpdate` from lib/su.dart. Called once, when the scope is first built. The first
  /// frame waits for it (2 seconds at most), so it shows the values saved on the device. Leave it out when the app
  /// calls `await SU.start(…)` itself before runApp.
  final Future<void> Function()? start;

  final Widget child;

  @override
  State<SkipUpdateScope> createState() => _SkipUpdateScopeState();
}

class _SkipUpdateScopeState extends State<SkipUpdateScope> {
  /// The longest the first frame waits for [SkipUpdateScope.start].
  static const _firstFrameWait = Duration(seconds: 2);

  bool _scheduled = false;

  @override
  void initState() {
    super.initState();
    SU.addListener(_changed); // first, so it hears what start() loads
    final start = widget.start;
    if (start != null) _start(start);
  }

  /// Calls [start] and holds the first frame until it completes or [_firstFrameWait] passes. The hold ends even when
  /// the scope goes away in between, so the app always shows.
  void _start(Future<void> Function() start) {
    final Future<void> started;
    try {
      started = start();
    } catch (error, stack) {
      _report(error, stack);
      return;
    }
    var holding = false;
    var done = false;
    Timer? timer;
    void release() {
      done = true;
      timer?.cancel();
      if (!holding) return;
      holding = false;
      WidgetsBinding.instance.allowFirstFrame();
    }

    // then() rather than catchError() and whenComplete(): a SynchronousFuture's catchError() never completes.
    started.then((_) => release(), onError: (Object error, StackTrace stack) {
      _report(error, stack);
      release();
    });
    if (done) return; // completed right away (a SynchronousFuture): nothing to wait for
    holding = true;
    WidgetsBinding.instance.deferFirstFrame();
    timer = Timer(_firstFrameWait, release);
  }

  void _report(Object error, StackTrace stack) {
    FlutterError.reportError(FlutterErrorDetails(
      exception: error,
      stack: stack,
      library: 'skipupdate',
      context: ErrorDescription('while starting SkipUpdate'),
    ));
  }

  @override
  void dispose() {
    SU.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (!mounted || _scheduled) return;
    // Never mark widgets dirty in the middle of a frame (a listener could fire from build); wait for its end.
    if (SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks) {
      _scheduled = true;
      SchedulerBinding.instance.addPostFrameCallback((_) {
        _scheduled = false;
        _rebuildAll();
      });
    } else {
      _rebuildAll();
    }
  }

  void _rebuildAll() {
    if (!mounted) return;
    void visit(Element element) {
      element.markNeedsBuild();
      element.visitChildren(visit);
    }

    (context as Element).visitChildren(visit);
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
