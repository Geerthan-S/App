# UI theme: Midnight Fade (chosen Dec 12)

The app's light theme is picked by `AppThemeVariant.current` in
`lib/core/design_system/app_theme.dart`. The default is now `midnightFade`:

- Full-width top band that fades from deep navy (#0A1A38) into royal blue
  (#2563EB), with a curved bottom edge and soft arcs echoing the logo swoosh.
- Headline numbers sit together in one rounded pill.
- Pill-shaped buttons with a blue gradient; navy bottom bar.

The other looks (`original`, `clinical`, `midnight`, `sky`) stay available:
change `current` to switch. The look itself lives in `AppStyle`
(`lib/core/design_system/app_style.dart`), and the header is
`WorkspaceHero` (`lib/core/widgets/workspace_hero.dart`), used by the doctor
home and the hospital dashboard.

## Rendering screenshots without a device

`test_screens/` renders real screens on invented demo data (fake Firestore,
mocked Auth and callables). It sits outside `test/`, so `flutter test` skips it.

    flutter test test_screens/render_screens_test.dart \
      --dart-define=SHOTS_DIR=/tmp/shots \
      [--dart-define=SHOTS_VARIANT=midnightFade]

Firestore and Auth are reached through `AppFirebase`
(`lib/core/firebase/app_firebase.dart`) so tests can swap in fakes.

## Not yet checked on a device

These changes were made in a Linux cloud session. `flutter analyze` shows no
errors or warnings and `flutter test` passes, but the screens still need a look
on a real iPhone and Android phone, including dark mode (unchanged).
