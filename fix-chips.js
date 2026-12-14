const fs = require('fs');
const file = 'App.js';
let code = fs.readFileSync(file, 'utf8');
const find = /<ScrollView horizontal showsHorizontalScrollIndicator=\{false\}\s*contentContainerStyle=\{styles\.chipsRow\}>/;
if (!find.test(code)) { console.log('Not found'); process.exit(1); }
fs.copyFileSync(file, 'App.backup.js');
code = code.replace(find, () => `<ScrollView style={{ maxHeight: 100 }} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.chipsRow, { flexDirection: 'row', flexWrap: 'wrap' }]}>`);
fs.writeFileSync(file, code);
console.log('Done');