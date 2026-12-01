# Jetpack Compose is optional: SkipUpdate uses it only when the app has it (Redraw.kt). Apps without Compose would
# otherwise fail R8 with "Missing class androidx.compose.runtime…".
-dontwarn androidx.compose.runtime.**
