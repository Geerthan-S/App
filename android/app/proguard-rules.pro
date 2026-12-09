# App-specific R8 keep rules for release builds.
# Flutter, Firebase and the other plugins contribute their own consumer rules,
# so nothing is needed here yet. Add a -keep rule if a release build fails at
# runtime with ClassNotFoundException or a missing JSON/reflection field.

# Razorpay Checkout (razorpay_flutter), as its documentation asks.
-keepattributes *Annotation*
-dontwarn com.razorpay.**
-keep class com.razorpay.** {*;}
-optimizations !method/inlining/
-keepclasseswithmembers class * {
  public void onPayment*(...);
}
