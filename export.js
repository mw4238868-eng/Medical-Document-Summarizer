// Turns the summary into a PDF and opens the share sheet (WhatsApp, Files, ...).
import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function sharePdf(name, summary) {
  const body = summary
    .filter((s) => s.items.length)
    .map((s) => `<h3>${escape(s.title)}</h3><ul>${s.items.map((i) => `<li>${escape(i)}</li>`).join('')}</ul>`)
    .join('');
  const html = `<html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:24px"><h2>Medical summary - ${escape(name)}</h2><p>Sample data. AI summary, check it against the original.</p>${body}</body></html>`;
  if (Platform.OS === 'web') {
    const page = window.open('', '_blank');
    page.document.write(html);
    page.document.close();
    page.print();
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}
