import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';

/// Demo content for the screenshot renderer. Names are invented.
class DemoData {
  static const doctorUid = 'demo-doctor';
  static const hospitalUid = 'demo-hospital-admin';
  static const orgId = 'org-apollo-demo';
  static const featuredDutyId = 'duty-1';

  static final _now = DateTime.now();
  static String _at(int days, int hour) =>
      DateTime(_now.year, _now.month, _now.day + days, hour).toUtc().toIso8601String();

  static Map<String, dynamic> _duty(String id, String facility, String city, String specialty, String dept,
          int days, int start, int hours, int amount, int headcount, int remaining, {String org = 'org-x', double? rating}) =>
      {
        'dutyId': id,
        'facilityName': facility,
        'city': city,
        'department': dept,
        'specialtyName': specialty,
        'qualificationRequired': 'MBBS, MD preferred',
        'experienceMinYears': 2,
        'schedule': {'startAt': _at(days, start), 'endAt': _at(days, start + hours), 'shiftType': start >= 20 ? 'night' : 'morning'},
        'paymentTerms': {'amount': amount, 'basis': 'per_shift', 'expectedPaymentTiming': 'end_of_shift'},
        'headcount': headcount,
        'remainingHeadcount': remaining,
        'status': 'published',
        'isVerifiedOrg': true,
        'organizationId': org,
        'organizationType': 'hospital',
        'facilityId': 'fac-$id',
        'notes': 'Casualty cover with one senior consultant on call. Meals and a rest room are provided.',
        'createdAt': Timestamp.fromDate(_now.subtract(Duration(hours: days * 3 + 1))),
        'version': 1,
        'posterRating': rating,
      };

  static Map<String, dynamic> get featuredDuty =>
      _duty(featuredDutyId, 'Kauvery Hospital', 'Alwarpet, Chennai', 'Emergency Medicine', 'Casualty', 1, 20, 12, 4500, 2, 1, rating: 4.7);

  static List<Map<String, dynamic>> get _duties => [
        featuredDuty,
        _duty('duty-2', 'MIOT International', 'Manapakkam, Chennai', 'General Medicine', 'Ward', 2, 8, 8, 3200, 1, 1, rating: 4.5),
        _duty('duty-3', 'Prashanth Hospital', 'Velachery, Chennai', 'Paediatrics', 'NICU', 2, 20, 12, 5000, 1, 1, rating: 4.8),
        _duty('duty-4', 'SIMS Hospital', 'Vadapalani, Chennai', 'Anaesthesia', 'OT', 3, 8, 10, 6000, 2, 2, rating: 4.6),
        _duty('duty-5', 'Kauvery Hospital', 'Alwarpet, Chennai', 'General Medicine', 'ICU', 4, 14, 8, 3800, 1, 1),
      ];

  static List<Map<String, dynamic>> get _orgDuties => [
        _duty('h-1', 'Apollo Speciality, Vanagaram', 'Chennai', 'Emergency Medicine', 'Casualty', 1, 20, 12, 4500, 2, 1, org: orgId),
        _duty('h-2', 'Apollo Speciality, Vanagaram', 'Chennai', 'General Medicine', 'Ward', 2, 8, 8, 3200, 1, 1, org: orgId),
        _duty('h-3', 'Apollo Speciality, Vanagaram', 'Chennai', 'Anaesthesia', 'OT', 3, 8, 10, 6000, 1, 0, org: orgId)..['status'] = 'filled',
      ];

  static Future<void> seed(FakeFirebaseFirestore db, {required bool asHospital}) async {
    await db.collection('doctors').doc(doctorUid).set({
      'fullName': 'Dr. Arjun Raman',
      'qualification': 'MBBS, MD (General Medicine)',
      'council': 'Tamil Nadu Medical Council',
      'registrationNo': 'TNMC 123456',
      'primarySpecialty': 'General Medicine',
      'specialties': ['General Medicine', 'Emergency Medicine'],
      'yearsOfExperience': 6,
      'preferredCities': ['Chennai', 'Chengalpattu'],
      'bio': 'Emergency and ward cover across Chennai. Calm on night shifts.',
      'isVerified': true,
      'trackRecord': {'posted': 0, 'completed': 42, 'cancelled': 1},
    });
    for (final d in [..._duties, ..._orgDuties]) {
      await db.collection('duties').doc(d['dutyId'] as String).set(d);
    }
    final assign = [
      ('a-1', doctorUid, 'Dr. Arjun Raman', 'MIOT International', 'confirmed', 1, 8, 'org-x'),
      ('a-2', 'doc-2', 'Dr. Priya Shankar', 'Apollo Speciality, Vanagaram', 'confirmed', 1, 20, orgId),
      ('a-3', 'doc-3', 'Dr. Karthik Velu', 'Apollo Speciality, Vanagaram', 'selected', 2, 8, orgId),
      ('a-4', 'doc-4', 'Dr. Meera Iyer', 'Apollo Speciality, Vanagaram', 'completed', -2, 20, orgId),
    ];
    for (final a in assign) {
      await db.collection('assignments').doc(a.$1).set({
        'assignmentId': a.$1,
        'doctorId': a.$2,
        'doctorName': a.$3,
        'facilityName': a.$4,
        'department': 'Casualty',
        'specialtyName': 'Emergency Medicine',
        'status': a.$5,
        'organizationId': a.$8,
        'dutyId': 'h-1',
        'termsSnapshot': {'amount': 4500, 'startAt': _at(a.$6, a.$7), 'endAt': _at(a.$6, a.$7 + 12), 'basis': 'per_shift'},
        'updatedAt': Timestamp.fromDate(_now.subtract(const Duration(hours: 3))),
      });
    }
    final reviews = [('Kauvery Hospital', 5, 'Punctual and great with patients.'), ('MIOT International', 5, 'Handled a busy night calmly.'), ('SIMS Hospital', 4, 'Good handover notes.')];
    var i = 0;
    for (final r in reviews) {
      await db.collection('feedback').add({
        'targetId': doctorUid,
        'targetType': 'doctor',
        'reviewerName': r.$1,
        'rating': r.$2,
        'comment': r.$3,
        'createdAt': Timestamp.fromDate(_now.subtract(Duration(days: ++i))),
      });
    }
    await db.collection('organizations').doc(orgId).set({
      'organizationId': orgId,
      'displayName': 'Apollo Speciality, Vanagaram',
      'verificationState': 'approved',
      'organizationType': 'hospital',
    });
  }

  static Object? callable(String fn) {
    switch (fn) {
      case 'getMyOrganizations':
        return {
          'organizations': [
            {'organizationId': orgId, 'displayName': 'Apollo Speciality, Vanagaram', 'verificationState': 'approved', 'organizationType': 'hospital'},
          ],
        };
      case 'getBusinessFeatures':
        return {'flags': {'mutual_cancellation_enabled': true, 'solo_posting_enabled': true}, 'plans': <Object>[]};
      case 'getDoctorPublicProfile':
      case 'getHospitalProfile':
        return {
          'trackRecord': {'posted': 0, 'accepted': 44, 'completed': 42, 'cancelled': 1, 'lateCancelled': 0, 'averageRating': 4.8, 'standing': 'good', 'recent': <Object>[]},
        };
      case 'getProfileHistory':
        return {'items': <Object>[], 'nextCursor': null};
      default:
        return <String, Object?>{};
    }
  }
}
