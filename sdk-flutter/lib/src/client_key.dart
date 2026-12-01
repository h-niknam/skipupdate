/// A client key split into its parts (SPEC.md section 2).
///
/// ```
/// https://su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5@api.example.com
/// http://su_test_k2j4h5g6f7d8s9a0q1w2e3r4t5@localhost:8788
/// ```
class SUClientKey {
  const SUClientKey({required this.token, required this.base, required this.environment});

  /// `su_test_…` or `su_live_…`.
  final String token;

  /// Scheme, host and port, without a path: `http://localhost:8788`.
  final String base;

  /// `test` or `live`.
  final String environment;

  static final _token = RegExp(r'^su_(test|live)_[a-z0-9]+$');

  /// Splits a client key into token and base URL. Returns null when it isn't a valid key.
  static SUClientKey? parse(String? clientKey) {
    try {
      final uri = Uri.parse((clientKey ?? '').trim());
      final token = Uri.decodeComponent(uri.userInfo.split(':').first);
      final match = _token.firstMatch(token);
      if (match == null || (uri.scheme != 'http' && uri.scheme != 'https') || uri.host.isEmpty) return null;
      final port = uri.hasPort ? ':${uri.port}' : '';
      // Uri keeps IPv6 hosts without brackets.
      final host = uri.host.contains(':') ? '[${uri.host}]' : uri.host;
      return SUClientKey(token: token, base: '${uri.scheme}://$host$port', environment: match.group(1)!);
    } catch (_) {
      return null;
    }
  }

  @override
  String toString() => 'SUClientKey($environment, $base)';
}
