// `dart run skipupdate` in a Flutter app's folder: makes lib/su.dart from your SkipUpdate keys. See README.md, or run
// `dart run skipupdate --help`. It runs on the plain Dart VM, so nothing it imports may use Flutter.
import 'dart:io';

import 'package:skipupdate/src/cli/command.dart';

Future<void> main(List<String> args) async {
  exitCode = await runSkipUpdate(args);
}
