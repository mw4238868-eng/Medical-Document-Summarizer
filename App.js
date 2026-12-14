import { createElement, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as Speech from 'expo-speech';
import { File, Paths } from 'expo-file-system';
import { sharePdf } from './export';
import { cancelReminder, EMPTY, loadExtras, saveExtras, scheduleReminder } from './extras';
import { askDocument, compare, deleteDocument, explainTerms, extractText, getDocuments, SAMPLE_TEXT, summarize, translate } from './summarize';

// ---------- Design tokens ----------
const LIGHT = {
  bg: '#F4F6FA', card: '#FFFFFF', ink: '#0F172A', text: '#1E293B', sub: '#64748B', line: '#E7EBF2', track: '#E4E9F2', outer: '#DCE3EE',
  primary: '#1D6FEA', primaryDark: '#1553B8', primarySoft: '#EAF1FE',
  green: '#12A150', greenSoft: '#E6F6EC', amber: '#C26A00', amberSoft: '#FEF3E2',
  red: '#DC2626', redSoft: '#FDEBEB', teal: '#0E8A96', tealSoft: '#E3F6F8', purple: '#7C3AED', purpleSoft: '#F1EAFE',
};
const DARK = {
  bg: '#0B1220', card: '#151E2F', ink: '#F1F5F9', text: '#E2E8F0', sub: '#94A3B8', line: '#27344A', track: '#0F1828', outer: '#05080F',
  primary: '#4C8DF6', primaryDark: '#1553B8', primarySoft: '#1B2D4D',
  green: '#34C77B', greenSoft: '#12301F', amber: '#F0A64B', amberSoft: '#362611',
  red: '#F87171', redSoft: '#3B1A1A', teal: '#3CC4D0', tealSoft: '#10303A', purple: '#A78BFA', purpleSoft: '#2A1F45',
};
// The colors, section looks and styles in use. applyTheme() rebuilds them for dark mode and large text.
const C = { ...LIGHT };
let META, BADGE, styles;
let applied = '';
function applyTheme(dark, big) {
  const key = `${dark}-${big}`;
  if (key === applied) return;
  applied = key;
  Object.assign(C, dark ? DARK : LIGHT);
  // section -> [icon, color, soft background]
  META = {
    Condition: ['pulse', C.primary, C.primarySoft],
    Findings: ['flask', C.teal, C.tealSoft],
    Medicines: ['medkit', C.green, C.greenSoft],
    'Follow-up': ['calendar', C.purple, C.purpleSoft],
    'Key points': ['alert-circle', C.amber, C.amberSoft],
    Warnings: ['warning', C.red, C.redSoft],
  };
  BADGE = {
    ok: ['checkmark-circle', 'Found in original', C.green, C.greenSoft],
    partial: ['remove-circle', 'Partly found', C.amber, C.amberSoft],
    check: ['warning', 'Please check', C.red, C.redSoft],
    none: ['ellipse-outline', 'Not mentioned', C.sub, C.bg],
  };
  styles = makeStyles(big ? 1.18 : 1);
}
const TITLES = { home: 'Medical Summarizer', add: 'New summary', processing: 'Please wait', summary: 'Summary', history: 'History', reminders: 'Reminders', about: 'Settings' };
const STEPS = { add: 1, processing: 2, summary: 3 };
const TABS = [['summary', 'document-text', 'Summary'], ['ask', 'chatbubble-ellipses', 'Ask'], ['compare', 'git-compare', 'Compare'], ['original', 'document-attach', 'Original']];
const NAV = [['home', 'home', 'Home'], ['history', 'time', 'History'], ['add', 'add-circle', 'New'], ['reminders', 'alarm', 'Reminders'], ['about', 'settings', 'Settings']];
const MISSING = /^not mentioned/i;
const real = (section) => section.items.filter((i) => !MISSING.test(i));
const split = (item) => {
  const cut = item.indexOf(': ');
  return cut > 0 ? [item.slice(0, cut), item.slice(cut + 2)] : [item, ''];
};
const QUESTIONS = [
  'What medicines do I need to take?',
  'When is my follow-up?',
  'Explain this in simple words',
  'What warning signs should I watch for?',
  'What do the test results mean?',
];
const PROCESS_STEPS = ['Reading your document', 'Finding the key information', 'Building your summary'];

const clock = (hour, minute) => `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
const today = () => new Date().toDateString();
const takenKey = (name) => `${today()}|${name.toLowerCase()}`;
// "in 4 weeks" -> 28. The person can change it before saving.
function daysFrom(text) {
  const found = text.match(/(\d+)\s*(day|week|month)/i);
  return found ? Number(found[1]) * { day: 1, week: 7, month: 30 }[found[2].toLowerCase()] : 7;
}
function confirmDelete(message, action) {
  if (Platform.OS === 'web') {
    if (window.confirm(message)) action();
    return;
  }
  Alert.alert('Delete?', message, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: action }]);
}

const Icon = ({ name, size = 20, color = C.ink }) => <Ionicons name={name} size={size} color={color} />;
const IconBadge = ({ name, color, bg, size = 40 }) => (
  <View style={{ width: size, height: size, borderRadius: size / 3, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={name} size={size * 0.5} color={color} />
  </View>
);

export default function App() {
  const [screen, setScreen] = useState('home');
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [doc, setDoc] = useState(null); // the document on screen: name, source, summary, saved, fromHistory
  const [docs, setDocs] = useState([]);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [arabic, setArabic] = useState(null);
  const [showArabic, setShowArabic] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [tab, setTab] = useState('summary');
  const [closed, setClosed] = useState({});
  const [filter, setFilter] = useState('all');
  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState([]);
  const [busy, setBusy] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [extracting, setExtracting] = useState(false);
  const [tries, setTries] = useState(0);
  const [extras, setExtras] = useState(EMPTY); // reminders, taken marks, dark mode, large text
  const [picker, setPicker] = useState(null); // the reminder being set
  const [pickerError, setPickerError] = useState('');
  const [terms, setTerms] = useState(null);
  const [openTerm, setOpenTerm] = useState('');
  const extractingFor = useRef(null);
  applyTheme(extras.dark, extras.big);
  const docId = useRef(0);
  const scroller = useRef(null);

  useEffect(() => {
    if (screen !== 'processing') return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [screen]);

  useEffect(() => {
    loadExtras().then(setExtras);
  }, []);

  function updateExtras(change) {
    setExtras((old) => {
      const next = { ...old, ...change(old) };
      saveExtras(next);
      return next;
    });
  }

  const meds = {
    taken: (name) => !!extras.taken[takenKey(name)],
    toggle: (name) =>
      updateExtras((old) => {
        const kept = Object.fromEntries(Object.entries(old.taken).filter(([k]) => k.startsWith(`${today()}|`)));
        if (kept[takenKey(name)]) delete kept[takenKey(name)];
        else kept[takenKey(name)] = true;
        return { taken: kept };
      }),
    reminders: (name) => extras.reminders.filter((r) => r.name === name),
    remind: (kind, item) => {
      const [name, detail] = split(item);
      setPickerError('');
      setPicker({ kind, name, detail, hour: 9, minute: 0, days: daysFrom(detail || name) });
    },
  };

  async function saveReminder() {
    const { kind, name, detail, hour, minute, days } = picker;
    setPickerError('');
    try {
      let date = null;
      if (kind === 'followup') {
        date = new Date();
        date.setDate(date.getDate() + days);
        date.setHours(hour, minute, 0, 0);
        if (date <= new Date()) throw new Error('This time has passed. Choose a later day or hour.');
      }
      const time = clock(hour, minute);
      const when = date ? date.toISOString() : null;
      if (extras.reminders.some((r) => r.name === name && r.time === time && (r.when || '').slice(0, 10) === (when || '').slice(0, 10))) {
        throw new Error('This reminder is already saved.');
      }
      const id = await scheduleReminder({
        kind, hour, minute, date,
        title: kind === 'medicine' ? 'Medicine time' : 'Follow-up today',
        body: detail ? `${name}: ${detail.replace(/,?\s*not mentioned/gi, '')}` : name,
      });
      updateExtras((old) => ({ reminders: [...old.reminders, { id, kind, name, detail, time, when }] }));
      setPicker(null);
    } catch (e) {
      setPickerError(e.message);
    }
  }

  const deleteReminder = (r) =>
    confirmDelete(`Remove the reminder for ${r.name}?`, async () => {
      try {
        await cancelReminder(r.id);
        updateExtras((old) => ({ reminders: old.reminders.filter((x) => x.id !== r.id) }));
      } catch {
        setError('Could not remove the reminder.');
      }
    });

  const removeDocument = (d) =>
    confirmDelete(`Delete "${d.name}" from history?`, async () => {
      try {
        await deleteDocument(d.id);
        setDocs((list) => list.filter((x) => x.id !== d.id));
      } catch {
        setError('Could not delete. Check that the server is running.');
      }
    });

  const explain = () =>
    run('terms', async () => {
      const id = docId.current;
      const list = await explainTerms(doc.summary);
      if (docId.current === id) setTerms(list);
    });

  // The Home screen shows the latest saved documents (silent if the server is off).
  useEffect(() => {
    if (screen === 'home') getDocuments().then(setDocs).catch(() => {});
  }, [screen]);

  useEffect(() => {
    if (tab !== 'compare' || !doc || doc.source.text || doc.extracted) return;
    const id = docId.current;
    if (extractingFor.current === id) return;
    extractingFor.current = id;
    setExtracting(true);
    extractText(doc.source)
      .then((t) => docId.current === id && setDoc((d) => (d ? { ...d, extracted: t } : d)))
      .catch((e) => {
        extractingFor.current = null;
        setError(e.message);
      })
      .finally(() => setExtracting(false));
  }, [tab, doc, tries]);

  function go(next) {
    setError('');
    Speech.stop();
    setSpeaking(false);
    setScreen(next);
  }

  function showDocument(next) {
    docId.current += 1;
    setDoc(next);
    setCopied(false);
    setArabic(null);
    setShowArabic(false);
    setTab('summary');
    setClosed({});
    setFilter('all');
    setQuestion('');
    setChat([]);
    setTerms(null);
    setOpenTerm('');
  }

  async function takePhoto() {
    setError('');
    if (Platform.OS !== 'web' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      setError('Camera permission is needed.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ base64: true, quality: 0.5 });
    if (result.canceled) return;
    const photo = result.assets[0];
    setFile({ name: 'Photo of document', mime: 'image/jpeg', base64: photo.base64 || photo.uri.split(',')[1] });
  }

  async function pickPhoto() {
    setError('');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.5 });
    if (result.canceled) return;
    const photo = result.assets[0];
    setFile({ name: 'Photo of document', mime: 'image/jpeg', base64: photo.base64 || photo.uri.split(',')[1] });
  }

  async function run(label, job) {
    setError('');
    setBusy(label);
    try {
      await job();
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  }

  const toggleArabic = () =>
    run('arabic', async () => {
      if (!arabic) setArabic(await translate(doc.summary));
      Speech.stop();
      setSpeaking(false);
      setShowArabic(!showArabic);
    });

  function ask(ready) {
    const q = (ready ?? question).trim();
    if (!q || busy) return;
    const earlier = chat;
    setChat([...earlier, { role: 'user', text: q }]);
    setQuestion('');
    run('ask', async () => {
      const reply = await askDocument(doc.source, q, earlier);
      setChat((c) => [...c, { role: 'ai', text: reply }]);
    });
  }

  function listen() {
    if (speaking) {
      Speech.stop();
      setSpeaking(false);
      return;
    }
    const sections = showArabic ? arabic : doc.summary;
    setSpeaking(true);
    Speech.speak(sections.filter((s) => s.items.length).map((s) => `${s.title}. ${s.items.join('. ')}`).join('. '), {
      language: showArabic ? 'ar' : 'en-US',
      onDone: () => setSpeaking(false),
    });
  }

  function newDocument() {
    setText('');
    setFile(null);
    go('add');
  }

  async function pickPdf() {
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' });
    if (!result.canceled) setFile(result.assets[0]);
  }

  async function start() {
    go('processing');
    try {
      const { saved, ...result } = await summarize(text, file);
      showDocument({ name: file ? file.name : 'Pasted text', ...result, saved: null });
      const id = docId.current;
      saved.then((ok) => setDoc((d) => (d && d.summary === result.summary ? { ...d, saved: ok } : d)));
      setScreen('summary');
      translate(result.summary)
        .then((ar) => docId.current === id && setArabic((a) => a ?? ar))
        .catch(() => {});
    } catch (e) {
      setError(e.message);
      setScreen('add');
    }
  }

  async function openHistory() {
    setDocs([]);
    setSearch('');
    go('history');
    try {
      setDocs(await getDocuments());
    } catch {
      setError('Cannot reach the database. Start it with: node server.js');
    }
  }

  async function openDocument(id) {
    try {
      showDocument({ ...(await getDocuments(id)), fromHistory: true });
      go('summary');
    } catch {
      setError('Could not open this document.');
    }
  }

  async function copy() {
    await Clipboard.setStringAsync(doc.summary.map((s) => `${s.title}:\n- ${s.items.join('\n- ')}`).join('\n\n'));
    setCopied(true);
  }

  const onNav = { home: () => go('home'), add: newDocument, history: openHistory, about: () => go('about'), reminders: () => go('reminders') };
  const topLevel = !!onNav[screen];
  const back = screen === 'summary' ? (doc?.fromHistory ? openHistory : () => go('add')) : null;
  const step = screen === 'summary' && doc?.fromHistory ? null : STEPS[screen];
  const shown = docs.filter((d) => d.name.toLowerCase().includes(search.toLowerCase()));
  const inAsk = screen === 'summary' && doc && tab === 'ask';

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle={extras.dark ? 'light-content' : 'dark-content'} backgroundColor={C.bg} />
      <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.nav}>
          {back && (
            <Pressable style={styles.backBtn} onPress={back} accessibilityLabel="Back">
              <Icon name="chevron-back" color={C.ink} />
            </Pressable>
          )}
          <View style={styles.flex}>
            {!!step && <Text style={styles.caption}>Step {step} of 3</Text>}
            <Text style={topLevel ? styles.largeTitle : styles.navTitle} numberOfLines={1}>{TITLES[screen]}</Text>
          </View>
          <View style={styles.sample}>
            <Text style={styles.sampleText}>Sample data</Text>
          </View>
        </View>
        {!!step && (
          <View style={styles.progress}>
            <View style={[styles.progressFill, { width: `${(step / 3) * 100}%` }]} />
          </View>
        )}

        {screen === 'processing' ? (
          <View style={styles.center}>
            <View style={styles.card}>
              <ActivityIndicator size="large" color={C.primary} />
              <Text style={[styles.title, styles.textCenter]}>Summarizing your document</Text>
              {PROCESS_STEPS.map((label, i) => {
                const active = i === (seconds < 5 ? 0 : seconds < 12 ? 1 : 2);
                const done = i < (seconds < 5 ? 0 : seconds < 12 ? 1 : 2);
                return (
                  <View key={label} style={styles.stepRow}>
                    <Icon name={done ? 'checkmark-circle' : active ? 'ellipsis-horizontal-circle' : 'ellipse-outline'} size={22} color={done ? C.green : active ? C.primary : C.line} />
                    <Text style={[styles.item, !done && !active && { color: C.sub }]}>{label}</Text>
                  </View>
                );
              })}
              <Text style={[styles.muted, styles.textCenter]}>{seconds}s</Text>
            </View>
          </View>
        ) : (
          <ScrollView
            ref={scroller}
            key={screen}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => inAsk && scroller.current?.scrollToEnd({ animated: true })}
          >
            {!!error && (
              <View style={styles.errorBox}>
                <Icon name="alert-circle" color={C.red} />
                <Text style={[styles.errorText, styles.flex]}>{error}</Text>
              </View>
            )}

            {screen === 'home' && (
              <>
                <View style={styles.hero}>
                  <View style={styles.flex}>
                    <Text style={styles.heroTitle}>Understand your medical documents in seconds</Text>
                    <Text style={styles.heroText}>Upload a PDF, take a photo or paste text.</Text>
                    <Pressable style={styles.heroBtn} onPress={newDocument}>
                      <Text style={styles.heroBtnText}>Start a summary</Text>
                      <Icon name="arrow-forward" size={16} color={C.primaryDark} />
                    </Pressable>
                  </View>
                  <Icon name="document-text" size={72} color="#ffffff55" />
                </View>

                <View style={styles.quickRow}>
                  <Quick icon="cloud-upload" label="Upload PDF" color={C.primary} bg={C.primarySoft} onPress={async () => { newDocument(); await pickPdf(); }} />
                  <Quick icon="camera" label="Take photo" color={C.teal} bg={C.tealSoft} onPress={async () => { newDocument(); await takePhoto(); }} />
                  <Quick icon="create" label="Paste text" color={C.purple} bg={C.purpleSoft} onPress={newDocument} />
                </View>

                <View style={styles.sectionTop}>
                  <Text style={styles.sectionTitle}>Recent</Text>
                  {docs.length > 0 && <Pressable onPress={openHistory}><Text style={styles.link}>See all</Text></Pressable>}
                </View>
                {docs.length === 0 ? (
                  <View style={[styles.card, styles.emptyCard]}>
                    <Icon name="folder-open-outline" size={30} color={C.sub} />
                    <Text style={styles.muted}>Your saved summaries will appear here.</Text>
                  </View>
                ) : (
                  docs.slice(0, 3).map((d) => <DocRow key={d.id} d={d} onPress={() => openDocument(d.id)} />)
                )}
                <View style={styles.notice}>
                  <Icon name="shield-checkmark" size={18} color={C.amber} />
                  <Text style={[styles.noticeText, styles.flex]}>AI can make mistakes. Always check the summary against the original.</Text>
                </View>
              </>
            )}

            {screen === 'add' && (
              <>
                {file ? (
                  <View style={[styles.card, styles.fileCard]}>
                    <IconBadge name={file.mime === 'image/jpeg' ? 'camera' : 'document-text'} color={C.primary} bg={C.primarySoft} size={46} />
                    <View style={styles.flex}>
                      <Text style={styles.cardTitle} numberOfLines={1}>{file.name}</Text>
                      <Text style={styles.muted}>Ready to summarize</Text>
                    </View>
                    <Pressable onPress={() => setFile(null)} accessibilityLabel="Remove file">
                      <Icon name="close-circle" size={26} color={C.sub} />
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <View style={styles.quickRow}>
                      <Quick icon="cloud-upload" label="Upload PDF" color={C.primary} bg={C.primarySoft} onPress={pickPdf} />
                      <Quick icon="camera" label="Take photo" color={C.teal} bg={C.tealSoft} onPress={takePhoto} />
                      <Quick icon="images" label="From gallery" color={C.purple} bg={C.purpleSoft} onPress={pickPhoto} />
                    </View>
                    <View style={styles.sectionTop}>
                      <Text style={styles.sectionTitle}>Or paste text</Text>
                      <Pressable style={styles.sampleChip} onPress={() => setText(SAMPLE_TEXT)}>
                        <Icon name="sparkles" size={14} color={C.primary} />
                        <Text style={styles.chipText}>Use sample</Text>
                      </Pressable>
                    </View>
                    <TextInput style={styles.input} multiline value={text} onChangeText={setText} placeholder="Type or paste sample medical text" placeholderTextColor={C.sub} />
                  </>
                )}
              </>
            )}

            {screen === 'summary' && doc && (
              <>
                <View style={[styles.card, styles.fileCard]}>
                  <IconBadge name="document-text" color={C.primary} bg={C.primarySoft} size={44} />
                  <View style={styles.flex}>
                    <Text style={styles.cardTitle} numberOfLines={1}>{doc.name}</Text>
                    {!doc.fromHistory && (
                      <Text style={{ fontSize: 12, fontWeight: '600', color: doc.saved === null ? C.sub : doc.saved ? C.green : C.red }}>
                        {doc.saved === null ? 'Saving...' : doc.saved ? 'Saved to dashboard' : 'Not saved. Run: node server.js'}
                      </Text>
                    )}
                  </View>
                </View>

                <View style={styles.tabs}>
                  {TABS.map(([key, icon, label]) => (
                    <Pressable key={key} style={[styles.tab, tab === key && styles.tabOn]} onPress={() => setTab(key)}>
                      <Icon name={icon} size={17} color={tab === key ? C.primary : C.sub} />
                      <Text style={[styles.tabText, tab === key && styles.tabTextOn]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>

                {tab === 'summary' && (
                  <>
                    <SummaryView doc={doc} view={showArabic ? arabic : doc.summary} rtl={showArabic} closed={closed} setClosed={setClosed} meds={meds} />
                    <View style={styles.card}>
                      <View style={styles.sectionHead}>
                        <IconBadge name="school" color={C.teal} bg={C.tealSoft} size={36} />
                        <Text style={styles.cardTitle}>Medical terms</Text>
                      </View>
                      {!terms ? (
                        busy === 'terms' ? <ActivityIndicator color={C.primary} /> : <Button outline icon="sparkles" label="Explain medical terms" onPress={explain} />
                      ) : terms.length === 0 ? (
                        <Text style={styles.muted}>No difficult terms found.</Text>
                      ) : (
                        <>
                          <View style={styles.chipsWrap}>
                            {terms.map((t) => (
                              <Pressable key={t.term} style={[styles.chip, openTerm === t.term && styles.chipOn]} onPress={() => setOpenTerm(openTerm === t.term ? '' : t.term)}>
                                <Text style={[styles.chipText, openTerm === t.term && styles.chipTextOn]}>{t.term}</Text>
                              </Pressable>
                            ))}
                          </View>
                          {terms.some((t) => t.term === openTerm) && (
                            <View style={styles.row}>
                              <Text style={[styles.item, styles.rtl]}>{terms.find((t) => t.term === openTerm).meaning}</Text>
                            </View>
                          )}
                          <Text style={styles.muted}>Tap a word. This is a general AI explanation, not part of your document.</Text>
                        </>
                      )}
                    </View>
                    <View style={styles.actionBar}>
                      <Action icon="language" label={busy === 'arabic' ? '...' : showArabic ? 'English' : 'عربي'} onPress={toggleArabic} />
                      <Action icon={speaking ? 'stop-circle' : 'volume-high'} label={speaking ? 'Stop' : 'Listen'} onPress={listen} />
                      <Action icon="share-outline" label="Share" onPress={() => run('share', () => sharePdf(doc.name, doc.summary))} />
                      <Action icon={copied ? 'checkmark' : 'copy-outline'} label={copied ? 'Copied' : 'Copy'} onPress={copy} />
                    </View>
                    <View style={styles.notice}>
                      <Icon name="information-circle" size={18} color={C.amber} />
                      <Text style={[styles.noticeText, styles.flex]}>AI can make mistakes. Use the Compare tab to check every item against the original.</Text>
                    </View>
                    <Button outline icon="add" label="Summarize another document" onPress={newDocument} />
                  </>
                )}

                {tab === 'ask' && (
                  <>
                    {chat.length === 0 && (
                      <View style={styles.emptyChat}>
                        <IconBadge name="chatbubble-ellipses" color={C.primary} bg={C.primarySoft} size={56} />
                        <Text style={styles.title}>Ask this document</Text>
                        <Text style={[styles.muted, styles.textCenter]}>Answers come only from this document. Ask your doctor before changing any medicine.</Text>
                      </View>
                    )}
                    {chat.map((m, i) => (
                      <View key={i} style={[styles.bubble, m.role === 'user' ? styles.userBubble : styles.aiBubble]}>
                        <Text style={m.role === 'user' ? styles.userText : styles.item}>{m.text}</Text>
                      </View>
                    ))}
                    {busy === 'ask' && (
                      <View style={[styles.bubble, styles.aiBubble]}>
                        <ActivityIndicator size="small" color={C.primary} />
                      </View>
                    )}
                  </>
                )}

                {tab === 'compare' && <Compare doc={doc} filter={filter} setFilter={setFilter} extracting={extracting} retry={() => setTries((n) => n + 1)} />}

                {tab === 'original' && (
                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>{doc.name}</Text>
                    {doc.source.mime === 'image/jpeg' ? (
                      <Image style={styles.photo} resizeMode="contain" source={{ uri: `data:image/jpeg;base64,${doc.source.data}` }} />
                    ) : doc.source.text ? (
                      <Text style={styles.item} selectable>{doc.source.text}</Text>
                    ) : (
                      <PdfViewer doc={doc} />
                    )}
                  </View>
                )}
              </>
            )}

            {screen === 'history' && (
              <>
                <View style={styles.searchBox}>
                  <Icon name="search" size={18} color={C.sub} />
                  <TextInput style={[styles.flex, styles.searchInput]} value={search} onChangeText={setSearch} placeholder="Search documents" placeholderTextColor={C.sub} />
                </View>
                {!error && !shown.length && (
                  <View style={styles.emptyChat}>
                    <Icon name="folder-open-outline" size={44} color={C.sub} />
                    <Text style={styles.muted}>No documents found.</Text>
                  </View>
                )}
                {shown.map((d) => <DocRow key={d.id} d={d} onPress={() => openDocument(d.id)} onDelete={() => removeDocument(d)} />)}
              </>
            )}

            {screen === 'reminders' && (
              <>
                {Platform.OS === 'web' && <Text style={styles.muted}>Reminders ring on the phone only.</Text>}
                {extras.reminders.length === 0 ? (
                  <View style={styles.emptyChat}>
                    <Icon name="alarm-outline" size={44} color={C.sub} />
                    <Text style={[styles.muted, styles.textCenter]}>No reminders yet. Open a summary and press "Remind me" on a medicine or a follow-up.</Text>
                  </View>
                ) : (
                  extras.reminders.map((r) => (
                    <View key={r.id} style={styles.card}>
                      <View style={styles.sectionHead}>
                        <IconBadge name={r.kind === 'medicine' ? 'medical' : 'calendar'} color={r.kind === 'medicine' ? C.green : C.purple} bg={r.kind === 'medicine' ? C.greenSoft : C.purpleSoft} size={40} />
                        <View style={styles.flex}>
                          <Text style={styles.cardTitle}>{r.name}</Text>
                          <Text style={styles.muted}>{r.when ? `${new Date(r.when).toDateString()} at ${r.time}${new Date(r.when) < new Date() ? ' (passed)' : ''}` : `Every day at ${r.time}`}</Text>
                        </View>
                        <Pressable onPress={() => deleteReminder(r)} accessibilityLabel="Delete reminder" hitSlop={8}>
                          <Icon name="trash-outline" size={20} color={C.red} />
                        </Pressable>
                      </View>
                      {r.kind === 'medicine' && <Taken on={meds.taken(r.name)} onPress={() => meds.toggle(r.name)} />}
                    </View>
                  ))
                )}
              </>
            )}

            {screen === 'about' && (
              <>
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Display</Text>
                  {[['dark', 'moon', 'Dark mode'], ['big', 'text', 'Large text']].map(([key, icon, label]) => (
                    <View key={key} style={styles.setting}>
                      <Icon name={icon} size={20} color={C.primary} />
                      <Text style={[styles.item, styles.flex]}>{label}</Text>
                      <Switch value={extras[key]} onValueChange={(on) => updateExtras(() => ({ [key]: on }))} accessibilityLabel={label} />
                    </View>
                  ))}
                </View>
                <Info icon="sparkles" title="How it works" lines={['Add a PDF, a photo or pasted text.', 'The AI (Google Gemini) writes a summary.', 'Read it, listen, ask questions, or compare it with the original.']} />
                <Info icon="shield-checkmark" title="Safety" lines={['This is a student prototype, not a medical product.', 'Use made-up documents only.', 'The AI can make mistakes. Check the original.']} />
                <Info icon="people" title="Team" lines={['Smart Skills']} />
              </>
            )}
          </ScrollView>
        )}

        {screen === 'add' && (
          <View style={styles.footer}>
            <Button icon="sparkles" label="Summarize" onPress={start} disabled={!text.trim() && !file} />
          </View>
        )}

        {inAsk && (
          <View style={styles.composer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {QUESTIONS.map((q) => (
                <Pressable key={q} style={styles.chip} onPress={() => ask(q)} disabled={!!busy}>
                  <Text style={styles.chipText}>{q}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.inputRow}>
              <TextInput style={styles.chatInput} value={question} onChangeText={setQuestion} onSubmitEditing={() => ask()} placeholder="Ask anything about this document" placeholderTextColor={C.sub} />
              <Pressable style={[styles.send, (!question.trim() || !!busy) && styles.disabled]} onPress={() => ask()} disabled={!question.trim() || !!busy} accessibilityLabel="Send">
                <Icon name="arrow-up" color="#fff" />
              </Pressable>
            </View>
          </View>
        )}

        {topLevel && (
          <View style={styles.tabBar}>
            {NAV.map(([key, icon, label]) => {
              const on = screen === key;
              return (
                <Pressable key={key} style={styles.navItem} onPress={onNav[key]}>
                  <Icon name={on || key === 'add' ? icon : `${icon}-outline`} size={key === 'add' ? 30 : 24} color={on || key === 'add' ? C.primary : C.sub} />
                  <Text style={[styles.navText, on && { color: C.primary }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </KeyboardAvoidingView>
      <Modal visible={!!picker} transparent animationType="slide" onRequestClose={() => setPicker(null)}>
        <View style={styles.shade}>
          {picker && (
            <View style={styles.sheet}>
              <Text style={styles.title}>{picker.kind === 'medicine' ? 'Medicine reminder' : 'Follow-up reminder'}</Text>
              <Text style={styles.cardTitle}>{picker.name}</Text>
              {!!picker.detail && <Text style={styles.muted}>{picker.detail}</Text>}
              {picker.kind === 'followup' && (
                <Stepper label="Days from today" value={String(picker.days)} onStep={(n) => setPicker((p) => ({ ...p, days: Math.max(0, p.days + n) }))} />
              )}
              <Stepper label="Hour" value={clock(picker.hour, picker.minute)} onStep={(n) => setPicker((p) => ({ ...p, hour: (p.hour + n + 24) % 24 }))} />
              <Stepper label="Minutes" value={String(picker.minute).padStart(2, '0')} onStep={(n) => setPicker((p) => ({ ...p, minute: (p.minute + n + 60) % 60 }))} />
              <Text style={styles.muted}>{picker.kind === 'medicine' ? 'Rings every day until you delete it. For more than one dose a day, add a reminder for each time.' : 'Check the date with your clinic.'}</Text>
              {!!pickerError && <Text style={styles.errorText}>{pickerError}</Text>}
              <Button icon="alarm" label="Save reminder" onPress={saveReminder} />
              <Button outline label="Cancel" onPress={() => setPicker(null)} />
            </View>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// Summary tab: the condition on top, a strip of counts, then folding sections.
function SummaryView({ doc, view, rtl, closed, setClosed, meds }) {
  const at = (title) => doc.summary.findIndex((x) => x.title === title);
  const condition = real(doc.summary[at('Condition')] || { items: [] });
  const counts = ['Findings', 'Medicines', 'Follow-up', 'Key points'].map((t) => [t, real(doc.summary[at(t)] || { items: [] }).length]);
  const toggle = (title) => setClosed((c) => ({ ...c, [title]: !c[title] }));
  return (
    <>
      {condition.length > 0 && (
        <View style={styles.condition}>
          <View style={styles.conditionHead}>
            <Icon name="pulse" size={16} color="#cfe0ff" />
            <Text style={styles.conditionLabel}>{view[at('Condition')].title}</Text>
          </View>
          <Text style={[styles.conditionText, rtl && styles.rtl]}>{view[at('Condition')].items.join('\n')}</Text>
        </View>
      )}
      <View style={styles.stats}>
        {counts.map(([title, n]) => (
          <View key={title} style={styles.stat}>
            <Icon name={META[title][0]} size={18} color={META[title][1]} />
            <Text style={styles.statNumber}>{n}</Text>
            <Text style={styles.statLabel} numberOfLines={1}>{title}</Text>
          </View>
        ))}
      </View>
      {['Warnings', 'Key points', 'Medicines', 'Follow-up', 'Findings'].map((title) => {
        const s = at(title);
        if (s < 0) return null;
        const [icon, color, bg] = META[title];
        const items = real(doc.summary[s]).length ? view[s].items : [];
        return (
          <View key={title} style={[styles.card, (title === 'Key points' || title === 'Warnings') && { backgroundColor: color === C.red ? C.redSoft : C.amberSoft }]}>
            <Pressable style={styles.sectionHead} onPress={() => toggle(title)}>
              <IconBadge name={icon} color={color} bg={title === 'Key points' || title === 'Warnings' ? C.card : bg} size={36} />
              <Text style={[styles.cardTitle, styles.flex, rtl && styles.rtl]}>{view[s].title}</Text>
              <Text style={[styles.count, { color, backgroundColor: title === 'Key points' || title === 'Warnings' ? C.card : bg }]}>{items.length}</Text>
              <Icon name={closed[title] ? 'chevron-forward' : 'chevron-down'} size={18} color={C.sub} />
            </Pressable>
            {!closed[title] &&
              (items.length === 0 ? (
                <Text style={styles.muted}>Not mentioned in the document</Text>
              ) : (
                items.map((item, i) =>
                  rtl ? <Row key={i} item={item} rtl /> : title === 'Medicines' ? <MedCard key={i} item={item} meds={meds} /> : title === 'Findings' ? <Finding key={i} item={item} /> : title === 'Follow-up' ? <FollowUp key={i} item={item} meds={meds} /> : <Row key={i} item={item} />
                )
              ))}
          </View>
        );
      })}
    </>
  );
}

// "Medicine: dose, how often, how long" shown as a small card.
function MedCard({ item, meds }) {
  const [name, rest] = split(item);
  const parts = rest.split(/,\s*/);
  const labels = ['Dose', 'How often', 'How long'];
  return (
    <View style={styles.med}>
      <View style={styles.medHead}>
        <Icon name="medical" size={16} color={C.green} />
        <Text style={styles.medName}>{name}</Text>
      </View>
      {!!rest &&
        (parts.length === 3 ? (
          <View style={styles.medGrid}>
            {parts.map((p, i) => (
              <View key={i} style={styles.medCell}>
                <Text style={styles.medLabel}>{labels[i]}</Text>
                <Text style={styles.medValue}>{p}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.item}>{rest}</Text>
        ))}
      <View style={styles.medActions}>
        <Remind times={meds.reminders(name).map((r) => r.time)} onPress={() => meds.remind('medicine', item)} />
        <Taken on={meds.taken(name)} onPress={() => meds.toggle(name)} />
      </View>
    </View>
  );
}

function Remind({ times, onPress }) {
  return (
    <Pressable style={styles.chip} onPress={onPress}>
      <Text style={styles.chipText}>{times.length ? `\u23F0 ${times.join(', ')} +` : '\u23F0 Remind me'}</Text>
    </Pressable>
  );
}

function Taken({ on, onPress }) {
  return (
    <Pressable style={[styles.chip, on && { backgroundColor: C.greenSoft }]} onPress={onPress}>
      <Text style={[styles.chipText, on && { color: C.green }]}>{on ? '\u2714 Taken today' : 'Mark as taken'}</Text>
    </Pressable>
  );
}

function Stepper({ label, value, onStep }) {
  const step = label === 'Minutes' ? 5 : 1;
  return (
    <View style={styles.setting}>
      <Text style={[styles.item, styles.flex]}>{label}</Text>
      <Pressable style={styles.stepBtn} onPress={() => onStep(-step)} accessibilityLabel={`Less ${label}`}>
        <Icon name="remove" color={C.primary} />
      </Pressable>
      <Text style={styles.stepValue}>{value}</Text>
      <Pressable style={styles.stepBtn} onPress={() => onStep(step)} accessibilityLabel={`More ${label}`}>
        <Icon name="add" color={C.primary} />
      </Pressable>
    </View>
  );
}

function Finding({ item }) {
  const [label, value] = split(item);
  return (
    <View style={styles.finding}>
      <Text style={[styles.label, styles.flex]}>{label}</Text>
      {!!value && <Text style={styles.findingValue}>{value}</Text>}
    </View>
  );
}

function FollowUp({ item, meds }) {
  const [what, when] = split(item);
  return (
    <View style={styles.med}>
    <View style={styles.follow}>
      <Text style={[styles.item, styles.flex]}>{what}</Text>
      {!!when && (
        <View style={styles.when}>
          <Icon name="calendar" size={13} color={C.purple} />
          <Text style={styles.whenText}>{when}</Text>
        </View>
      )}
    </View>
    <View style={styles.medActions}>
      <Remind times={meds.reminders(what).map((r) => `${new Date(r.when).toLocaleDateString()} ${r.time}`)} onPress={() => meds.remind('followup', item)} />
    </View>
    </View>
  );
}

// Compare tab: every summary item is checked against the original text (no AI, so it is instant).
function Compare({ doc, filter, setFilter, extracting, retry }) {
  const text = doc.source.text || doc.extracted;
  if (!text) {
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Compare with original</Text>
        {extracting ? (
          <View style={styles.empty}>
            <ActivityIndicator color={C.primary} />
            <Text style={styles.item}>Reading the text of your file so it can be compared...</Text>
          </View>
        ) : (
          <>
            <Text style={styles.item}>The text of this file was not read yet.</Text>
            <Button label="Try again" onPress={retry} />
          </>
        )}
      </View>
    );
  }
  const result = compare(doc.summary, text);
  const counted = result.flatMap((s) => s.items).filter((i) => i.status !== 'none');
  const verified = counted.filter((i) => i.status === 'ok').length;
  const todo = counted.length - verified;
  const percent = counted.length ? Math.round((verified / counted.length) * 100) : 0;
  return (
    <>
      <View style={styles.card}>
        <View style={styles.verifyHead}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>Verification</Text>
            <Text style={styles.muted}>{todo === 0 ? 'Every item was found in the original.' : `${todo} item${todo > 1 ? 's' : ''} need a check.`}</Text>
          </View>
          <Text style={[styles.bigNumber, todo > 0 && { color: C.amber }]}>{percent}%</Text>
        </View>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${percent}%`, backgroundColor: todo > 0 ? C.amber : C.green }]} />
        </View>
        <Text style={styles.muted}>{verified} of {counted.length} items verified</Text>
      </View>
      <View style={styles.chipsWrap}>
        {[['all', 'All items'], ['check', `Needs check (${todo})`]].map(([key, label]) => (
          <Pressable key={key} style={[styles.chip, filter === key && styles.chipOn]} onPress={() => setFilter(key)}>
            <Text style={[styles.chipText, filter === key && styles.chipTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {result.map((s) => {
        const items = s.items.filter((x) => x.status !== 'none' && (filter === 'all' || x.status !== 'ok'));
        if (!items.length) return null;
        const [icon, color, bg] = META[s.title] || META.Condition;
        return (
          <View key={s.title} style={styles.card}>
            <View style={styles.sectionHead}>
              <IconBadge name={icon} color={color} bg={bg} size={32} />
              <Text style={styles.cardTitle}>{s.title}</Text>
            </View>
            {items.map((x, i) => (
              <View key={i} style={styles.row}>
                <Text style={styles.item}>{x.item}</Text>
                <View style={[styles.pill, { backgroundColor: BADGE[x.status][3] }]}>
                  <Icon name={BADGE[x.status][0]} size={14} color={BADGE[x.status][2]} />
                  <Text style={[styles.pillText, { color: BADGE[x.status][2] }]}>{BADGE[x.status][1]}</Text>
                </View>
              </View>
            ))}
          </View>
        );
      })}
      {filter === 'check' && todo === 0 && <Text style={[styles.muted, styles.textCenter]}>Nothing to check.</Text>}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{doc.source.text ? 'Original text' : 'Text read from your file'}</Text>
        {!doc.source.text && <Text style={styles.muted}>The AI read this text from the file, so it may have small reading mistakes.</Text>}
        <Text style={styles.item} selectable>{text}</Text>
      </View>
    </>
  );
}

function Row({ item, rtl }) {
  const [label, value] = split(item);
  return (
    <View style={styles.row}>
      {value ? (
        <>
          <Text style={[styles.label, rtl && styles.rtl]}>{label}</Text>
          <Text style={[styles.item, rtl && styles.rtl]}>{value}</Text>
        </>
      ) : (
        <Text style={[styles.item, rtl && styles.rtl]}>{item}</Text>
      )}
    </View>
  );
}

// Shows the original PDF. On the web it is shown inside the page; on a phone it opens in the phone's PDF viewer.
function PdfViewer({ doc }) {
  const [url, setUrl] = useState(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (Platform.OS !== 'web' || !doc.source.data) return;
    const bytes = Uint8Array.from(atob(doc.source.data), (c) => c.charCodeAt(0));
    const made = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [doc.source.data]);

  async function openPdf() {
    setProblem('');
    try {
      const file = new File(Paths.cache, 'original.pdf');
      file.create({ overwrite: true });
      file.write(Uint8Array.from(atob(doc.source.data), (c) => c.charCodeAt(0)));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: doc.name });
    } catch (e) {
      setProblem('Could not open the PDF: ' + e.message);
    }
  }

  if (Platform.OS === 'web') {
    return url ? createElement('iframe', { src: url, style: { width: '100%', height: 620, border: 0, borderRadius: 12 } }) : <Text style={styles.muted}>Loading PDF...</Text>;
  }
  return (
    <View style={styles.empty}>
      <Icon name="document-text" size={44} color={C.primary} />
      <Text style={[styles.item, styles.textCenter]}>This is a PDF file. Open it in your phone's PDF viewer, then come back to compare it with the summary.</Text>
      <Button icon="open-outline" label="Open PDF" onPress={openPdf} />
      {!!problem && <Text style={styles.errorText}>{problem}</Text>}
    </View>
  );
}

function Action({ icon, label, onPress }) {
  return (
    <Pressable style={styles.action} onPress={onPress}>
      <View style={styles.actionCircle}>
        <Icon name={icon} size={22} color={C.primary} />
      </View>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

function Quick({ icon, label, color, bg, onPress }) {
  return (
    <Pressable style={[styles.quick, styles.card]} onPress={onPress}>
      <IconBadge name={icon} color={color} bg={bg} size={44} />
      <Text style={styles.quickText}>{label}</Text>
    </Pressable>
  );
}

function DocRow({ d, onPress, onDelete }) {
  return (
    <View style={[styles.card, styles.fileCard]}>
      <Pressable style={styles.docMain} onPress={onPress}>
        <IconBadge name="document-text" color={C.primary} bg={C.primarySoft} size={44} />
        <View style={styles.flex}>
          <Text style={styles.cardTitle} numberOfLines={1}>{d.name}</Text>
          <Text style={styles.muted}>{new Date(d.created).toLocaleString()}</Text>
        </View>
      </Pressable>
      {onDelete ? (
        <Pressable onPress={onDelete} accessibilityLabel={`Delete ${d.name}`} hitSlop={8} style={styles.trash}>
          <Icon name="trash-outline" size={20} color={C.red} />
        </Pressable>
      ) : (
        <Icon name="chevron-forward" size={18} color={C.sub} />
      )}
    </View>
  );
}

function Button({ label, onPress, disabled, outline, icon }) {
  return (
    <Pressable style={[styles.button, outline && styles.outline, disabled && styles.disabled]} onPress={onPress} disabled={disabled}>
      {!!icon && <Icon name={icon} size={18} color={outline ? C.primary : '#fff'} />}
      <Text style={[styles.buttonText, outline && { color: C.primary }]}>{label}</Text>
    </Pressable>
  );
}

function Info({ icon, title, lines }) {
  return (
    <View style={styles.card}>
      <View style={styles.sectionHead}>
        <IconBadge name={icon} color={C.primary} bg={C.primarySoft} size={36} />
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {lines.map((line) => (
        <Text key={line} style={styles.item}>{line}</Text>
      ))}
    </View>
  );
}

function makeStyles(scale) {
const shadow = { shadowColor: '#101828', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2 };
const sheet = {
  root: { flex: 1, alignItems: 'center', backgroundColor: Platform.OS === 'web' ? C.outer : C.bg, paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0 },
  page: { flex: 1, width: '100%', maxWidth: 480, backgroundColor: C.bg },
  flex: { flex: 1 },
  textCenter: { textAlign: 'center' },

  // navigation
  nav: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10 },
  backBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  largeTitle: { fontSize: 26, fontWeight: '800', color: C.ink, letterSpacing: -0.4 },
  navTitle: { fontSize: 20, fontWeight: '700', color: C.ink },
  caption: { fontSize: 12, color: C.sub, fontWeight: '600' },
  sample: { backgroundColor: C.amberSoft, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  sampleText: { fontSize: 11, fontWeight: '700', color: C.amber },
  progress: { height: 3, backgroundColor: C.line, marginHorizontal: 18, borderRadius: 2 },
  progressFill: { height: 3, backgroundColor: C.primary, borderRadius: 2 },
  tabBar: { flexDirection: 'row', backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, paddingTop: 8, paddingBottom: 10 },
  navItem: { flex: 1, alignItems: 'center', gap: 2 },
  navText: { fontSize: 11, fontWeight: '600', color: C.sub },

  // layout
  body: { padding: 18, gap: 14, paddingBottom: 28 },
  center: { flex: 1, padding: 18, justifyContent: 'center' },
  footer: { padding: 16, backgroundColor: C.bg },
  card: { backgroundColor: C.card, borderRadius: 20, padding: 16, gap: 10, ...shadow },
  fileCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  emptyCard: { alignItems: 'center', paddingVertical: 24 },
  emptyChat: { alignItems: 'center', gap: 10, paddingVertical: 30, paddingHorizontal: 20 },
  empty: { alignItems: 'center', gap: 12, padding: 12 },
  sectionTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: C.ink },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },

  // text
  title: { fontSize: 20, fontWeight: '800', color: C.ink },
  cardTitle: { fontSize: 16, fontWeight: '700', color: C.ink },
  item: { lineHeight: 22, color: C.text, fontSize: 15 },
  muted: { color: C.sub, fontSize: 13, lineHeight: 18 },
  link: { color: C.primary, fontWeight: '700' },
  label: { fontWeight: '700', color: C.primary },
  rtl: { textAlign: 'right', writingDirection: 'rtl' },
  errorBox: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: C.redSoft, padding: 12, borderRadius: 14 },
  errorText: { color: C.red, fontSize: 14 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: C.amberSoft, padding: 12, borderRadius: 14 },
  noticeText: { color: C.amber, fontSize: 13, lineHeight: 18 },

  // home
  hero: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.primary, borderRadius: 24, padding: 20, gap: 8, ...shadow },
  heroTitle: { fontSize: 22, fontWeight: '800', color: '#fff', lineHeight: 28 },
  heroText: { color: '#D6E5FF', marginTop: 6, lineHeight: 20 },
  heroBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, marginTop: 14 },
  heroBtnText: { color: C.primaryDark, fontWeight: '800' },
  quickRow: { flexDirection: 'row', gap: 12 },
  quick: { flex: 1, alignItems: 'center', paddingVertical: 16 },
  quickText: { fontSize: 13, fontWeight: '700', color: C.ink },

  // add
  input: { minHeight: 180, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 14, fontSize: 15, color: C.ink, textAlignVertical: 'top' },
  sampleChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.primarySoft, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14 },
  button: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, backgroundColor: C.primary, borderRadius: 16, paddingVertical: 16 },
  outline: { backgroundColor: C.card, borderWidth: 1.5, borderColor: C.primary },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 16 },

  // history
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 14, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line },
  searchInput: { paddingVertical: 12, fontSize: 15, color: C.ink },

  // summary
  tabs: { flexDirection: 'row', backgroundColor: C.track, borderRadius: 16, padding: 4, gap: 4 },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 8, borderRadius: 12 },
  tabOn: { backgroundColor: C.card, ...shadow },
  tabText: { fontSize: 11, fontWeight: '600', color: C.sub },
  tabTextOn: { color: C.primary },
  condition: { backgroundColor: C.primary, borderRadius: 22, padding: 20, gap: 8, ...shadow },
  conditionHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  conditionLabel: { color: '#CFE0FF', fontSize: 13, fontWeight: '700' },
  conditionText: { color: '#fff', fontSize: 20, fontWeight: '800', lineHeight: 28 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: C.card, borderRadius: 16, paddingVertical: 12, alignItems: 'center', gap: 2, ...shadow },
  statNumber: { fontSize: 20, fontWeight: '800', color: C.ink },
  statLabel: { fontSize: 11, color: C.sub },
  count: { fontWeight: '800', fontSize: 12, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  actionBar: { flexDirection: 'row', justifyContent: 'space-around', backgroundColor: C.card, borderRadius: 20, paddingVertical: 14, ...shadow },
  action: { alignItems: 'center', gap: 6, minWidth: 64 },
  actionCircle: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 12, fontWeight: '600', color: C.ink },
  row: { backgroundColor: C.bg, borderRadius: 14, padding: 12, gap: 6 },
  med: { backgroundColor: C.bg, borderRadius: 16, padding: 12, gap: 10 },
  medHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  medName: { fontSize: 15, fontWeight: '800', color: C.ink, flex: 1 },
  medGrid: { flexDirection: 'row', gap: 8 },
  medCell: { flex: 1, backgroundColor: C.card, borderRadius: 12, padding: 10 },
  medLabel: { fontSize: 11, color: C.sub, fontWeight: '600' },
  medValue: { fontSize: 13, color: C.ink, fontWeight: '700', marginTop: 2 },
  finding: { flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: C.line, paddingVertical: 10 },
  findingValue: { flex: 1, textAlign: 'right', color: C.ink, fontWeight: '700' },
  follow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.bg, borderRadius: 14, padding: 12 },
  when: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.purpleSoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  whenText: { color: C.purple, fontWeight: '700', fontSize: 12 },
  photo: { width: '100%', height: 420 },

  // ask
  bubble: { borderRadius: 18, padding: 12, maxWidth: '88%' },
  userBubble: { alignSelf: 'flex-end', backgroundColor: C.primary, borderBottomRightRadius: 6 },
  aiBubble: { alignSelf: 'flex-start', backgroundColor: C.card, borderBottomLeftRadius: 6, ...shadow },
  userText: { color: '#fff', lineHeight: 22, fontSize: 15 },
  composer: { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, paddingTop: 10, paddingBottom: 12, gap: 10 },
  chipsRow: { paddingHorizontal: 14, gap: 8 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  chatInput: { flex: 1, backgroundColor: C.bg, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, fontSize: 15, color: C.ink },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: C.primarySoft, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  chipText: { color: C.primary, fontSize: 13, fontWeight: '700' },
  chipOn: { backgroundColor: C.primary },
  chipTextOn: { color: '#fff' },

  // compare
  verifyHead: { flexDirection: 'row', alignItems: 'center' },
  bigNumber: { fontSize: 32, fontWeight: '800', color: C.green },
  bar: { height: 10, backgroundColor: C.line, borderRadius: 5, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  pillText: { fontSize: 12, fontWeight: '700' },

  // reminders, settings, delete
  docMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trash: { padding: 8, borderRadius: 12, backgroundColor: C.redSoft },
  medActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  shade: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: '#00000088' },
  sheet: { width: '100%', maxWidth: 480, backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32, gap: 10 },
  stepBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 84, textAlign: 'center', fontSize: 17, fontWeight: '800', color: C.ink },
};
// Large text: bigger letters everywhere except the narrow tab and counter labels.
const fixed = ['tabText', 'navText', 'statLabel'];
for (const [name, style] of Object.entries(sheet)) {
  if (scale === 1 || fixed.includes(name)) continue;
  if (style.fontSize) style.fontSize = Math.round(style.fontSize * scale);
  if (style.lineHeight) style.lineHeight = Math.round(style.lineHeight * scale);
}
return StyleSheet.create(sheet);
}
applyTheme(false, false);
