import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'su.dart';

/// Rebuilds the whole app when SkipUpdate values change (a download, the language, light/dark), keeping every
/// widget's state. Put it at the top, around MaterialApp or CupertinoApp:
///
/// ```dart
/// runApp(const SkipUpdateScope(child: ShopApp()));
/// ```
///
/// Then any widget can read `SUString.HOME_TITLE` and friends in build() and stays up to date. Changes are rare
/// (a new release, the user picking a language), so rebuilding everything is cheap. For finer control, use
/// `ListenableBuilder(listenable: SU.changes, …)` instead.
class SkipUpdateScope extends StatefulWidget {
  const SkipUpdateScope({super.key, required this.child});

  final Widget child;

  @override
  State<SkipUpdateScope> createState() => _SkipUpdateScopeState();
}

class _SkipUpdateScopeState extends State<SkipUpdateScope> {
  bool _scheduled = false;

  @override
  void initState() {
    super.initState();
    SU.addListener(_changed);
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
