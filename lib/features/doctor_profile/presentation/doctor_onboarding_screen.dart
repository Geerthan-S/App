/**
 * Doctor Onboarding & Council Registration Screen
 */

import 'dart:typed_data';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:image_picker/image_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/constants/app_constants.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_inputs.dart';
import '../data/doctor_repository.dart';
import '../../../core/widgets/onboarding_steps.dart';
import '../../../core/localization/language_provider.dart';
import '../../../core/widgets/profile_photo.dart';
import '../../../core/widgets/workspace_hero.dart';

class DoctorOnboardingScreen extends ConsumerStatefulWidget {
  const DoctorOnboardingScreen({super.key});

  @override
  ConsumerState<DoctorOnboardingScreen> createState() =>
      _DoctorOnboardingScreenState();
}

class _DoctorOnboardingScreenState
    extends ConsumerState<DoctorOnboardingScreen> {
  final _nameController = TextEditingController();
  final _regNoController = TextEditingController();
  final _experienceController = TextEditingController();
  final _permanentLocationController = TextEditingController();
  String _selectedCouncil = AppConstants.medicalCouncils.first;
  String _selectedDegree = AppConstants.degrees.first;
  String _selectedSpecialty = AppConstants.specialtiesFor(AppConstants.degrees.first).first;
  String _selectedCity = AppConstants.majorCities.first;
  bool _openToPermanentJob = false;
  bool _isLoading = false;
  XFile? _photo;
  Uint8List? _photoBytes;

  @override
  void dispose() {
    _nameController.dispose();
    _regNoController.dispose();
    _experienceController.dispose();
    _permanentLocationController.dispose();
    super.dispose();
  }

  void _showMessage(String message, Color background) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(backgroundColor: background, content: Text(message)),
    );
  }

  /// Mirrors the server's SubmitDoctorProfileSchema so obvious mistakes are
  /// caught before the round trip; the server still validates everything.
  String? _validate() {
    if (_nameController.text.trim().length < 2)
      return 'Enter your full name as registered.';
    if (_regNoController.text.trim().length < 2)
      return 'Enter your council registration number.';
    final years = int.tryParse(_experienceController.text.trim());
    if (years == null || years < 0 || years > 70)
      return 'Enter years of experience as a whole number (0–70).';
    if (_openToPermanentJob && _permanentLocationController.text.trim().length < 2)
      return ref.read(localizationProvider).translate('permanentJobLocationNeeded');
    return null;
  }

  Future<void> _submitProfile() async {
    final problem = _validate();
    if (problem != null) {
      _showMessage(problem, AppColors.rose);
      return;
    }
    setState(() => _isLoading = true);
    try {
      await DoctorRepository.saveProfile(
        fullName: _nameController.text.trim(),
        council: _selectedCouncil,
        registrationNo: _regNoController.text.trim(),
        qualification: _selectedDegree,
        primarySpecialty: _selectedSpecialty,
        preferredCities: [_selectedCity],
        yearsOfExperience: int.parse(_experienceController.text.trim()),
        openToPermanentJob: _openToPermanentJob,
        permanentJobLocation: _permanentLocationController.text,
      );
      // The photo is optional and not a credential; a failed upload never
      // blocks registration (it can be added later from the profile).
      final photo = _photo;
      if (photo != null) {
        try {
          await ProfilePhotos.upload(photo);
        } catch (_) {}
      }
      if (!mounted) return;
      _showMessage(
        'Profile saved. One last step: verify your registration.',
        AppColors.emerald,
      );
      context.go('/verification');
    } on FirebaseFunctionsException catch (e) {
      if (mounted)
        _showMessage(
          e.message ?? 'Could not save profile. Try again.',
          AppColors.rose,
        );
    } catch (_) {
      if (mounted)
        _showMessage(
          'Could not save profile. Check your connection and try again.',
          AppColors.rose,
        );
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _pickPhoto() async {
    try {
      final picked = await ProfilePhotos.pick();
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      if (mounted)
        setState(() {
          _photo = picked;
          _photoBytes = bytes;
        });
    } catch (e) {
      _showMessage(
        e is StateError ? e.message : 'Could not open your photos.',
        AppColors.rose,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final loc = ref.watch(localizationProvider);
    return Scaffold(
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(loc.translate('doctorRegistration'))),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: AppSpacing.paddingScreen,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const OnboardingSteps(current: 2, labelKey: 'stepDetails'),
              const SizedBox(height: AppSpacing.lg),
              Center(
                child: Semantics(
                  button: true,
                  label: 'Add profile photo',
                  child: GestureDetector(
                    onTap: _pickPhoto,
                    child: Column(
                      children: [
                        Container(
                          width: 92,
                          height: 92,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: colors.surfaceElevated,
                            border: Border.all(
                              color: colors.accent.withValues(alpha: 0.35),
                              width: 2,
                            ),
                            image: _photoBytes == null
                                ? null
                                : DecorationImage(
                                    image: MemoryImage(_photoBytes!),
                                    fit: BoxFit.cover,
                                  ),
                          ),
                          child: _photoBytes == null
                              ? Icon(
                                  Icons.add_a_photo_rounded,
                                  color: colors.accent,
                                  size: 30,
                                )
                              : null,
                        ),
                        const SizedBox(height: 6),
                        Text(
                          _photoBytes == null
                              ? loc.translate('addPhoto')
                              : loc.translate('changePhoto'),
                          style: AppTypography.labelBold(colors.accent),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text(
                loc.translate('professionalIdentity'),
                style: AppTypography.headingLarge(colors.textPrimary),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                loc.translate('officialDetailsHint'),
                style: AppTypography.bodyMedium(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.lg),
              AppTextField(
                label: loc.translate('fullNameLabel'),
                hintText: 'e.g. Dr. Priya Raman',
                controller: _nameController,
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                loc.translate('medicalCouncil'),
                style: AppTypography.labelBold(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xs),
              DropdownButtonFormField<String>(
                isExpanded: true,
                value: _selectedCouncil,
                dropdownColor: colors.surface,
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                style: AppTypography.bodyLarge(colors.textPrimary),
                decoration: const InputDecoration(),
                items: AppConstants.medicalCouncils
                    .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                    .toList(),
                onChanged: (val) => setState(() => _selectedCouncil = val!),
              ),
              const SizedBox(height: AppSpacing.md),
              AppTextField(
                label: loc.translate('registrationNumber'),
                hintText: 'As printed on your council certificate',
                controller: _regNoController,
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                loc.translate('highestDegree'),
                style: AppTypography.labelBold(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xs),
              DropdownButtonFormField<String>(
                isExpanded: true,
                key: const Key('degree'),
                value: _selectedDegree,
                dropdownColor: colors.surface,
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                style: AppTypography.bodyLarge(colors.textPrimary),
                decoration: const InputDecoration(),
                items: AppConstants.degrees
                    .map((d) => DropdownMenuItem(value: d, child: Text(d)))
                    .toList(),
                onChanged: (val) => setState(() {
                  _selectedDegree = val!;
                  final allowed = AppConstants.specialtiesFor(val);
                  if (!allowed.contains(_selectedSpecialty)) _selectedSpecialty = allowed.first;
                }),
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                loc.translate('specialtyForDegree'),
                style: AppTypography.labelBold(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xs),
              DropdownButtonFormField<String>(
                isExpanded: true,
                // Rebuilt per degree so the list and choice always match it.
                key: ValueKey('specialty-$_selectedDegree'),
                value: _selectedSpecialty,
                dropdownColor: colors.surface,
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                style: AppTypography.bodyLarge(colors.textPrimary),
                decoration: const InputDecoration(),
                items: AppConstants.specialtiesFor(_selectedDegree)
                    .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                    .toList(),
                onChanged: (val) => setState(() => _selectedSpecialty = val!),
              ),
              const SizedBox(height: AppSpacing.md),
              AppTextField(
                label: loc.translate('yearsExperience'),
                hintText: 'e.g. 5',
                controller: _experienceController,
                keyboardType: TextInputType.number,
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                loc.translate('preferredCity'),
                style: AppTypography.labelBold(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xs),
              DropdownButtonFormField<String>(
                isExpanded: true,
                value: _selectedCity,
                dropdownColor: colors.surface,
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                style: AppTypography.bodyLarge(colors.textPrimary),
                decoration: const InputDecoration(),
                items: AppConstants.majorCities
                    .map(
                      (city) =>
                          DropdownMenuItem(value: city, child: Text(city)),
                    )
                    .toList(),
                onChanged: (val) => setState(() => _selectedCity = val!),
              ),
              const SizedBox(height: AppSpacing.lg),
              CheckboxListTile(
                key: const Key('permanent-job'),
                value: _openToPermanentJob,
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                activeColor: colors.accent,
                title: Text(
                  loc.translate('permanentJobTick'),
                  style: AppTypography.bodyLarge(colors.textPrimary),
                ),
                subtitle: Text(
                  loc.translate('permanentJobHint'),
                  style: AppTypography.bodySmall(colors.textMuted),
                ),
                onChanged: (v) => setState(() => _openToPermanentJob = v ?? false),
              ),
              if (_openToPermanentJob) ...[
                const SizedBox(height: AppSpacing.sm),
                AppTextField(
                  key: const Key('permanent-location'),
                  label: loc.translate('permanentJobLocation'),
                  hintText: 'e.g. Chennai, OMR',
                  controller: _permanentLocationController,
                ),
              ],
              const SizedBox(height: AppSpacing.xl),
              AppButton(
                label: loc.translate('saveContinue'),
                isLoading: _isLoading,
                onPressed: _submitProfile,
              ),
              const SizedBox(height: AppSpacing.lg),
            ],
          ),
        ),
      ),
    );
  }
}
