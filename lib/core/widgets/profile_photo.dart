import 'dart:typed_data';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:uuid/uuid.dart';

import '../config/backend_config.dart';
import '../firebase/app_firebase.dart';

/// Profile photos live at public/avatars/{uid}/{uuid}.{ext}. The bytes are
/// read through Storage rules (signed-in users only) and kept in memory, so
/// a photo that appears in many rows downloads once.
class ProfilePhotos {
  ProfilePhotos._();

  static const maxBytes = 2 * 1024 * 1024;
  static final Map<String, Future<Uint8List?>> _cache = {};

  static Future<Uint8List?> load(String path) => _cache.putIfAbsent(path, () async {
        if (Firebase.apps.isEmpty) return null;
        try {
          return await FirebaseStorage.instance.ref(path).getData(maxBytes);
        } catch (_) {
          _cache.remove(path);
          return null;
        }
      });

  /// Lets the user pick a photo, shrunk on the device. Returns null if they
  /// cancelled.
  static Future<XFile?> pick({ImageSource source = ImageSource.gallery}) async {
    final picked = await ImagePicker().pickImage(
      source: source,
      maxWidth: 720,
      maxHeight: 720,
      imageQuality: 85,
      preferredCameraDevice: CameraDevice.front,
    );
    if (picked == null) return null;
    final size = await picked.length();
    if (size == 0 || size > maxBytes) throw StateError('Choose a photo smaller than 2 MB.');
    return picked;
  }

  /// Uploads [picked] to the user's own folder and puts it on their profile.
  static Future<String> upload(XFile picked) async {
    final uid = AppFirebase.auth.currentUser?.uid;
    if (uid == null) throw StateError('Sign in first.');
    final bytes = await picked.readAsBytes();
    final name = picked.name.toLowerCase();
    final (ext, type) = name.endsWith('.png')
        ? ('png', 'image/png')
        : name.endsWith('.webp')
            ? ('webp', 'image/webp')
            : ('jpg', 'image/jpeg');
    final path = 'public/avatars/$uid/${const Uuid().v4()}.$ext';
    await FirebaseStorage.instance.ref(path).putData(bytes, SettableMetadata(contentType: type));
    await BackendConfig.functions.httpsCallable('setProfilePhoto').call<Map<String, dynamic>>({'path': path});
    _cache[path] = Future.value(bytes);
    return path;
  }

  /// Pick and upload in one go. Returns the new path, or null if cancelled.
  static Future<String?> pickAndSet({ImageSource source = ImageSource.gallery}) async {
    final picked = await pick(source: source);
    return picked == null ? null : upload(picked);
  }

  static Future<void> remove() async {
    await BackendConfig.functions.httpsCallable('setProfilePhoto').call<Map<String, dynamic>>({'path': null});
  }
}

/// A round photo from Storage, showing [fallback] while loading or if missing.
class ProfilePhotoImage extends StatelessWidget {
  final String path;
  final double size;
  final Widget fallback;

  const ProfilePhotoImage({super.key, required this.path, required this.size, required this.fallback});

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Uint8List?>(
      future: ProfilePhotos.load(path),
      builder: (context, snap) {
        final bytes = snap.data;
        if (bytes == null) return fallback;
        return ClipOval(
          child: Image.memory(bytes, width: size, height: size, fit: BoxFit.cover, gaplessPlayback: true),
        );
      },
    );
  }
}
