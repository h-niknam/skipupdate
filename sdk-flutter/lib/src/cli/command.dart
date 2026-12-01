// `dart run skipupdate`: makes lib/su.dart in a Flutter app's folder from what's published on SkipUpdate (build.dart),
// with the keys saved in skipupdate.json. Plain Dart: it runs on the Dart VM, without Flutter.
import 'dart:convert';
import 'dart:io';

import 'build.dart';
import 'code.dart';

const _configFile = 'skipupdate.json';
const _defaultOutput = 'lib/su.dart';
const _assetsFolder = 'assets/su-assets'; // where the app looks for built-in images (SU.start's assetsFolder)
const _where = 'Run: dart run skipupdate --test-key "https://su_test_…" --live-key "https://su_live_…" '
    '(from the SkipUpdate panel: Settings → Keys for your apps).';

const _help = '''
Makes lib/su.dart from your SkipUpdate keys: SUString, SUColor, … for every key on Test, the values built into the
app (Test's in debug builds, Live's in release builds) and startSkipUpdate(). Run it in your Flutter app's folder.

  dart run skipupdate --test-key "https://su_test_…" --live-key "https://su_live_…"
      The first time. The keys (from the SkipUpdate panel: Settings → Keys for your apps) are saved in skipupdate.json.
  dart run skipupdate
      Again after you publish new keys.

Options:
  --test-key <key>   your Test key, for debug builds
  --live-key <key>   your Live key, for release builds
  --offline          use the last download instead of the server
  --help             this text

Images are built in when pubspec.yaml lists assets/su-assets/ under flutter: assets:, so they show offline too.

skipupdate.json can also say where the file goes ("dart": "lib/su.dart"), where the images go ("assets"), and which
"version" and "build" the server gets for version rules (the default: pubspec.yaml's version). Then, in main():

  runApp(const SkipUpdateScope(start: startSkipUpdate, child: MyApp()));
''';

/// Runs `dart run skipupdate` with [args] in [dir] (the app's folder; the current one by default) and returns the exit
/// code. Says what it did in [out] and problems in [err].
Future<int> runSkipUpdate(List<String> args, {String? dir, StringSink? out, StringSink? err, HttpClient? http}) async {
  out ??= stdout;
  err ??= stderr;
  try {
    final options = _parse(args);
    if (options.help) {
      out.write(_help);
      return 0;
    }
    await _run(options, dir ?? Directory.current.path, out, http);
    return 0;
  } on BuildProblem catch (problem) {
    err.writeln('SkipUpdate: ${problem.message}');
    return 1;
  } on FileSystemException catch (error) {
    final reason = error.osError?.message;
    err.writeln('SkipUpdate: ${error.message}${error.path != null ? ': ${error.path}' : ''}${reason != null ? ' ($reason)' : ''}');
    return 1;
  }
}

typedef _Options = ({String? testKey, String? liveKey, bool offline, bool help});

_Options _parse(List<String> args) {
  String? testKey;
  String? liveKey;
  var offline = false;
  var help = false;
  for (var i = 0; i < args.length; i++) {
    final arg = args[i];
    final equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    final name = equals > 0 ? arg.substring(0, equals) : arg;
    String value() {
      if (equals > 0) return arg.substring(equals + 1);
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw BuildProblem('$name needs a key after it, like $name "https://su_${name == '--live-key' ? 'live' : 'test'}_…".');
      }
      return args[++i];
    }

    switch (name) {
      case '--test-key':
        testKey = value();
      case '--live-key':
        liveKey = value();
      case '--offline' when equals < 0:
        offline = true;
      case '--help' || '-h' when equals < 0:
        help = true;
      default:
        throw BuildProblem("There's no option $arg. Run: dart run skipupdate --help");
    }
  }
  return (testKey: testKey, liveKey: liveKey, offline: offline, help: help);
}

Future<void> _run(_Options options, String dir, StringSink out, HttpClient? http) async {
  final pubspec = File(_path(dir, 'pubspec.yaml'));
  if (!pubspec.existsSync()) {
    throw const BuildProblem("There's no pubspec.yaml here. Run this in your Flutter app's folder, the one with pubspec.yaml.");
  }
  final configFile = File(_path(dir, _configFile));
  final config = _readConfig(configFile);

  // Keys given now win over the saved ones. They're saved when the run works.
  final given = {
    if (options.testKey != null) 'testKey': jsTrim(options.testKey!),
    if (options.liveKey != null) 'liveKey': jsTrim(options.liveKey!),
  };
  final warnings = <String>[];
  final keys = checkKeys(
    testKey: given['testKey'] ?? config['testKey'],
    liveKey: given['liveKey'] ?? config['liveKey'],
    where: _where,
    warnings: warnings,
  );

  final output = config['dart'] is String && (config['dart'] as String).trim().isNotEmpty ? (config['dart'] as String).trim() : _defaultOutput;
  final file = File(_path(dir, output));
  final exists = file.existsSync();
  if (exists && !utf8.decode(file.readAsBytesSync(), allowMalformed: true).startsWith(generatedMark)) {
    throw BuildProblem("$output is your own file, so SkipUpdate doesn't write over it. Delete it, or pick another file: "
        '"dart": "lib/skipupdate.dart" in $_configFile.');
  }

  final pubspecText = pubspec.readAsStringSync();
  final app = _appVersion(pubspecText);
  final cacheDir = _path(dir, '.dart_tool/skipupdate');
  final client = http ?? HttpClient(); // one for every download
  try {
    Build? build;
    try {
      build = await loadBuild(
        test: keys.test,
        live: keys.live,
        platforms: const ['ios', 'android'],
        version: _text(config['version']) ?? app.version ?? '0.0.0',
        build: _text(config['build']) ?? app.build ?? '0',
        cacheDir: cacheDir,
        offline: options.offline,
        newKeysDir: dir,
        client: 'dart',
        http: client,
      );
    } on BuildProblem catch (problem) {
      // Offline, or the server can't be reached, with nothing saved yet: the file made earlier stays.
      final reason = problem.noCopyReason;
      if (reason == null || !exists) rethrow;
      warnings.add('${capitalized(reason)}, so $output stays as it is.');
    }

    // The images, so they show offline and on the very first launch: Flutter builds in the folders pubspec.yaml lists.
    final imageWarnings = <String>[];
    final ids = build == null ? const <String>[] : imageIds([build.test, build.live]);
    final folder = _folder(config['assets']) ?? (listsAssets(pubspecText, _assetsFolder) ? _assetsFolder : null);
    var images = 0;
    if (ids.isNotEmpty && (folder == null || !listsAssets(pubspecText, folder))) {
      imageWarnings.add("Images aren't built in: add ${folder ?? _assetsFolder}/ under flutter: assets: in pubspec.yaml, and they show offline too.");
    }
    if (folder != null) {
      for (final id in ids) {
        List<int>? bytes;
        for (final key in [keys.test, keys.live]) {
          if (key != null) bytes ??= await loadAsset(key.base, id, cacheDir: cacheDir, offline: options.offline, http: client);
        }
        final target = _path(dir, '$folder/$id');
        if (bytes != null) {
          if (writeBytesIfChanged(target, bytes)) images++;
        } else if (!isAssetId(id) || !File(target).existsSync()) {
          imageWarnings.add("Couldn't download the image $id, so it isn't built in. It shows once the app downloads it.");
        }
      }
    }

    if (given.entries.any((entry) => config[entry.key] != entry.value)) {
      // Merged with what's there, like the SkipUpdate MCP server's fields (app, platform, dart, …).
      writeIfChanged(configFile.path, '${stringify({...config, ...given}, pretty: true)}\n');
      out.writeln('SkipUpdate: saved your keys in $_configFile. Next time, just run: dart run skipupdate');
    }
    final written = build != null && writeIfChanged(file.path, dartFile(build, keys: (test: keys.test.text, live: keys.live?.text)));
    for (final warning in [...warnings, ...?build?.warnings, ...?build?.releaseWarnings, ...imageWarnings]) {
      out.writeln('SkipUpdate: $warning');
    }
    if (images > 0) out.writeln('SkipUpdate: wrote $images ${images == 1 ? 'image' : 'images'} to $folder');
    if (build == null) return;
    out.writeln(written ? 'SkipUpdate: wrote $output (${_about(build.code)})' : 'SkipUpdate: $output is up to date (${_about(build.code)})');
  } finally {
    if (http == null) client.close(force: true);
  }
}

/// True when [pubspec] (pubspec.yaml's text) lists [folder]/ under flutter: assets:, so Flutter builds the files in it
/// into the app. Read line by line: YAML's block style (the usual one), or a list like `assets: [a/, b/]`.
bool listsAssets(String pubspec, String folder) {
  final wanted = '${_folder(folder)}/';
  bool isWanted(String entry) {
    var text = entry.trim();
    if (text.startsWith('path:')) text = text.substring(5).trim(); // `- path: assets/su-assets/`, with flavors
    if (text.length >= 2 && (text[0] == '"' || text[0] == "'") && text.endsWith(text[0])) text = text.substring(1, text.length - 1);
    return (text.startsWith('./') ? text.substring(2) : text) == wanted;
  }

  var inFlutter = false;
  int? keysIndent; // of the keys in flutter:
  int? listIndent; // of flutter: assets:, while its list goes on
  for (final raw in const LineSplitter().convert(pubspec)) {
    final line = raw.replaceFirst(RegExp(r'(^|\s)#.*'), '').trimRight();
    final text = line.trimLeft();
    if (text.isEmpty) continue;
    final indent = line.length - text.length;
    if (indent == 0) {
      inFlutter = text == 'flutter:';
      keysIndent = listIndent = null;
      continue;
    }
    if (!inFlutter) continue;
    keysIndent ??= indent;
    if (listIndent != null && (indent > listIndent || (indent == listIndent && text.startsWith('-')))) {
      if (text.startsWith('-') && isWanted(text.substring(1))) return true;
      continue;
    }
    listIndent = null;
    final assets = RegExp(r'^assets:(.*)$').firstMatch(text);
    if (assets == null || indent != keysIndent) continue; // deferred components have assets: lists of their own
    final rest = assets[1]!.trim();
    if (rest.isEmpty) listIndent = indent;
    if (rest.startsWith('[') && rest.endsWith(']') && rest.substring(1, rest.length - 1).split(',').any(isWanted)) return true;
  }
  return false;
}

/// A folder from skipupdate.json or for pubspec.yaml: with / between folders, without ./ in front or / at the end.
String? _folder(Object? value) {
  if (value is! String) return null;
  var folder = value.trim().replaceAll(r'\', '/');
  while (folder.startsWith('./')) {
    folder = folder.substring(2);
  }
  while (folder.endsWith('/')) {
    folder = folder.substring(0, folder.length - 1);
  }
  return folder.isEmpty ? null : folder;
}

/// skipupdate.json, or nothing yet. The SkipUpdate MCP server keeps its own settings there too.
Map<String, Object?> _readConfig(File file) {
  if (!file.existsSync()) return {};
  try {
    final config = jsonDecode(file.readAsStringSync());
    if (config is Map<String, Object?>) return config;
  } on FormatException {
    // said below
  }
  throw const BuildProblem("$_configFile isn't valid JSON. Fix it, or delete it and run: dart run skipupdate --test-key "
      '"https://su_test_…" --live-key "https://su_live_…"');
}

/// The `version: 1.2.3+4` line of pubspec.yaml: version 1.2.3, build 4. What the app sends the server too.
({String? version, String? build}) _appVersion(String pubspec) {
  final match = RegExp(r'''^version:[ \t]*["']?([^\s"'#+]+)(?:\+([^\s"'#]+))?''', multiLine: true).firstMatch(pubspec);
  return (version: match?[1], build: match?[2]);
}

String? _text(Object? value) => value is String && value.trim().isNotEmpty ? value.trim() : value is num ? jsNumber(value) : null;

/// "19 keys from Shop, Test release 1".
String _about(Map<String, Object?> code) {
  final count = (code['keys'] as Map?)?.length ?? 0;
  final app = code['app'] != null ? ' from ${oneLine(code['app'])}' : '';
  final release = code['release'] != null ? ', Test release ${jsString(code['release'])}' : '';
  return '$count ${count == 1 ? 'key' : 'keys'}$app$release';
}

/// [path] (with / between folders) inside [dir], unless it's absolute.
String _path(String dir, String path) {
  final relative = path.replaceAll(r'\', '/');
  return File(relative).isAbsolute ? relative : '${Directory(dir).absolute.path}/$relative';
}
