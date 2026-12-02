const { withGradleProperties } = require('expo/config-plugins');

/**
 * Expo SDK 58 prebuild enables R8 for release builds. WorkManager 2.7 (pulled
 * by play-services-ads for the rewarded ad) ships a Room database whose
 * generated implementation is stripped by R8, so the app crashes on startup
 * with "Failed to create an instance of androidx.work.impl.WorkDatabase".
 *
 * Disable minification for release until keep rules for WorkManager/Room are
 * added and verified on a production build.
 */
module.exports = function withMinifyDisabled(config) {
    return withGradleProperties(config, (gradleConfig) => {
        const key = 'android.enableMinifyInReleaseBuilds';
        const properties = gradleConfig.modResults;
        const index = properties.findIndex(
            (item) => item.type === 'property' && item.key === key
        );
        const entry = { type: 'property', key, value: 'false' };

        if (index >= 0) {
            properties[index] = entry;
        } else {
            properties.push(entry);
        }

        return gradleConfig;
    });
};
