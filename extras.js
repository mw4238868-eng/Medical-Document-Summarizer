// Saved on the phone: reminders, "taken" marks and display settings.
// Reminders use the phone's own notifications, so they ring even when the app is closed.
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';

const WEB = Platform.OS === 'web';
const NAME = 'medsum-extras.json';
export const EMPTY = { reminders: [], taken: {}, dark: false, big: false };

if (!WEB) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export async function loadExtras() {
  try {
    if (WEB) return { ...EMPTY, ...JSON.parse(localStorage.getItem(NAME) || '{}') };
    const file = new File(Paths.document, NAME);
    return file.exists ? { ...EMPTY, ...JSON.parse(await file.text()) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function saveExtras(data) {
  try {
    if (WEB) return localStorage.setItem(NAME, JSON.stringify(data));
    const file = new File(Paths.document, NAME);
    if (!file.exists) file.create();
    file.write(JSON.stringify(data));
  } catch (e) {
    console.warn('Could not save settings', e.message);
  }
}

// Medicines ring every day at hour:minute. A follow-up rings once, on `date`.
// Returns the id that cancels it later.
export async function scheduleReminder({ kind, title, body, hour, minute, date }) {
  if (WEB) return `web-${Date.now()}`; // saved in the list, but only a phone can ring
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) throw new Error('Allow notifications for Expo Go in the phone settings.');
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Reminders', importance: Notifications.AndroidImportance.HIGH });
  }
  const { DAILY, DATE } = Notifications.SchedulableTriggerInputTypes;
  const trigger = kind === 'medicine' ? { type: DAILY, hour, minute, channelId: 'default' } : { type: DATE, date, channelId: 'default' };
  return Notifications.scheduleNotificationAsync({ content: { title, body, sound: true }, trigger });
}

export async function cancelReminder(id) {
  if (!WEB) await Notifications.cancelScheduledNotificationAsync(id);
}
