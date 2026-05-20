/**
 * Haptic feedback utility using the Vibration API.
 * Provides subtle tactile feedback on supported devices.
 */

export function hapticLight() {
  if ('vibrate' in navigator) {
    navigator.vibrate(10);
  }
}

export function hapticMedium() {
  if ('vibrate' in navigator) {
    navigator.vibrate(20);
  }
}

export function hapticHeavy() {
  if ('vibrate' in navigator) {
    navigator.vibrate(40);
  }
}

export function hapticSuccess() {
  if ('vibrate' in navigator) {
    navigator.vibrate([10, 50, 20]);
  }
}

export function hapticError() {
  if ('vibrate' in navigator) {
    navigator.vibrate([30, 50, 30, 50, 30]);
  }
}
