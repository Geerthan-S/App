/**
 * Application Constants & Master Data
 */

class AppConstants {
  static const String appName = 'meDiAC';
  static const String packageName = 'com.geerthan.healthcareworkforce';
  static const String currentConsentVersion = 'v1.0_2026';

  // Centralized Assignment Offer Expiry Policy
  static const int defaultOfferExpiryHours = 12;
  static const String defaultOfferExpiryLabel = '12 Hours';

  // Supported Languages
  static const Map<String, String> supportedLanguages = {
    'en': 'English',
    'ta': 'தமிழ் (Tamil)',
    'hi': 'हिन्दी (Hindi)',
    'te': 'తెలుగు (Telugu)',
    'ml': 'മലയാളം (Malayalam)',
    'kn': 'ಕನ್ನಡ (Kannada)',
  };

  // Major Indian Medical Councils
  static const List<String> medicalCouncils = [
    'National Medical Commission (NMC)',
    'Tamil Nadu Medical Council',
    'Karnataka Medical Council',
    'Maharashtra Medical Council',
    'Delhi Medical Council',
    'Andhra Pradesh Medical Council',
    'Telangana State Medical Council',
    'Kerala State Medical Council',
    'West Bengal Medical Council',
    'Gujarat Medical Council',
  ];

  // Clinical Specialties
  static const List<String> specialties = [
    'General Medicine',
    'Emergency & Critical Care',
    'General Surgery',
    'Pediatrics',
    'Obstetrics & Gynecology',
    'Anesthesiology',
    'Orthopedics',
    'Cardiology',
    'Dermatology',
    'Pulmonology',
    'Radiology',
    'Psychiatry',
  ];

  // Degrees offered at sign-up, highest first in the list a doctor sees.
  static const List<String> degrees = ['MBBS', 'MD', 'MS', 'DNB', 'DM', 'Diploma (PG)'];

  /// Specialties a doctor can pick for each degree. Edit here to change the
  /// sign-up dropdown; every entry must be one of [specialties].
  static const Map<String, List<String>> specialtiesByDegree = {
    'MBBS': ['General Medicine', 'Emergency & Critical Care'],
    'MD': [
      'General Medicine', 'Emergency & Critical Care', 'Pediatrics', 'Anesthesiology',
      'Dermatology', 'Pulmonology', 'Radiology', 'Psychiatry',
    ],
    'MS': ['General Surgery', 'Orthopedics', 'Obstetrics & Gynecology'],
    'DNB': specialties,
    'DM': ['Cardiology', 'Pulmonology', 'Emergency & Critical Care'],
    'Diploma (PG)': [
      'Anesthesiology', 'Pediatrics', 'Obstetrics & Gynecology', 'Orthopedics',
      'Dermatology', 'Radiology', 'Psychiatry',
    ],
  };

  /// The specialties to offer for [degree]; every specialty for an unknown one.
  static List<String> specialtiesFor(String degree) => specialtiesByDegree[degree] ?? specialties;

  // Primary Metro & Tier-1/2 Hubs
  static const List<String> majorCities = [
    'Chennai',
    'Bengaluru',
    'Hyderabad',
    'Mumbai',
    'Delhi NCR',
    'Kolkata',
    'Coimbatore',
    'Kochi',
    'Pune',
    'Ahmedabad',
  ];
}
