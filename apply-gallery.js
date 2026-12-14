// Adds a "From gallery" button to App.js. Run inside the project folder: node apply-gallery.js
const fs = require('fs');
if (!fs.existsSync('App.js')) { console.log('ERROR: App.js not found. Run this inside the project folder.'); process.exit(1); }
let s = fs.readFileSync('App.js', 'utf8');
if (s.includes('pickPhoto')) { console.log('Already applied. Nothing to do.'); process.exit(0); }
fs.writeFileSync('App.backup.js', s);

const fn = `  async function pickPhoto() {
    setError('');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.5 });
    if (result.canceled) return;
    const photo = result.assets[0];
    setFile({ name: 'Photo of document', mime: 'image/jpeg', base64: photo.base64 || photo.uri.split(',')[1] });
  }

`;
const anchor = '  async function run(label, job) {';
if (!s.includes(anchor)) { console.log('ERROR: could not find the place for the function. Nothing changed.'); process.exit(1); }
s = s.replace(anchor, fn + anchor);

const btn = 'onPress={takePhoto} />';
const count = s.split(btn).length - 1;
if (count !== 1) { console.log('ERROR: expected 1 take-photo button, found ' + count + '. Nothing changed.'); process.exit(1); }
const line = s.split('\n').find((l) => l.includes(btn));
const indent = line.match(/^\s*/)[0];
s = s.replace(line, line + '\n' + indent + '<Quick icon="images" label="From gallery" color={C.purple} bg={C.purpleSoft} onPress={pickPhoto} />');

fs.writeFileSync('App.js', s);
console.log('Done. Backup saved as App.backup.js. Now reload the app.');
