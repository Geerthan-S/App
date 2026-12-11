import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Single place the app reaches Firestore and Firebase Auth.
///
/// Production code reads the default instances. Tests and the screenshot
/// renderer swap in fakes (see test/screenshots/) before any screen or
/// repository is touched, so real screens can be rendered with demo data and
/// no network.
class AppFirebase {
  AppFirebase._();

  static FirebaseFirestore? _firestore;
  static FirebaseAuth? _auth;

  static FirebaseFirestore get firestore =>
      _firestore ??= FirebaseFirestore.instance;
  static FirebaseAuth get auth => _auth ??= FirebaseAuth.instance;

  /// Test-only: replace the backends. Call before the first screen builds.
  static void useForTesting({FirebaseFirestore? firestore, FirebaseAuth? auth}) {
    if (firestore != null) _firestore = firestore;
    if (auth != null) _auth = auth;
  }
}
