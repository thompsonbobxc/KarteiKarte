// Inputs shared by the unit tests and the Swift parity test (the same cases as Tools/CoreTest/main.swift, plus more).
'use strict';

const chapter1 = { name: 'A1 Chapter 1', hidden: false, rows: [
  ['German', 'English', 'Type', 'Plural / Forms', 'Example', 'Notes'],
  ['der Notfall', 'emergency', 'Noun', 'die Notfälle', '', ''],
  ['die Frage', 'question', 'Noun', 'die Fragen', 'Ich habe eine Frage.', ''],
  ['sprechen', 'to speak', 'Verb', 'spricht · sprach · hat gesprochen', 'Sprichst du Deutsch?', ''],
  ['  schön ', 'beautiful', 'Adj', '', '', 'also: nice'],
  ['', 'no German', 'Noun', '', '', ''],
  ['die Leute', 'people', 'Noun', 'plural only', '', ''],
  ['der/die Deutsche', 'German person', 'n', '', '', ''],
]};
const chapter2 = { name: ' B1 Chapter 31 ', hidden: false, rows: [
  ['german', 'English translation', 'Word type', 'Forms', 'Beispiel', 'Note', 'Bedeutung'],
  ['die Frage', 'question (again)', 'Noun', '', 'Das ist die Frage.', '', 'etwas, das man wissen will'],
  ['die  Umwelt', 'environment', 'Noun', 'no plural', '', '', ''],
  ['schützen', 'to protect', '', '', '', '', ''],
  ['zum Beispiel', 'for example', 'Expression', '', '', '', ''],
  ['oft', 'often', 'adverb', '', '', '', ''],
]};
const nvv = { name: 'Nomen-Verb-Verbindungen', hidden: false, rows: [
  ['German', 'Bedeutung', 'English', 'Type', 'Example', 'Notes'],
  ['Angst haben vor (+ Dat.)', 'sich ängstigen vor', 'to be afraid of', 'Nomen-Verb', 'Ich habe Angst davor, zu spät zu kommen.', ''],
  ['in Frage kommen', 'möglich sein', 'to be possible', 'NVV', '', ''],
]};
const hidden = { name: '_orig Sheet1', hidden: false, rows: [['German', 'English'], ['alt', 'old']] };
const hidden2 = { name: 'Old stuff', hidden: true, rows: [['German', 'English'], ['alt', 'old']] };
const start = { name: 'Start Here', hidden: false, rows: [['German', 'English'], ['x', 'y']] };
const template = { name: 'New Chapter Template', hidden: false, rows: [['German', 'English'], ['x', 'y']] };
const notVocab = { name: 'Notes', hidden: false, rows: [['Something', 'Else'], ['a', 'b']] };
const wortbar = { name: 'Words I had to look up', hidden: false, rows: [
  ['First looked up', 'Search', 'From', 'Translation', 'To', 'German', 'Article', 'Word type', 'Grammar', 'Times looked up'],
  ['13/12/2026', 'gondola', 'English', 'Gondel', 'German', 'Gondel', 'die', 'noun', 'die Gondel (pl. die Gondeln)', '2'],
  ['13/12/2026', 'notfall', 'German', 'emergency', 'English', 'notfall', 'der', 'noun', 'der Notfall (pl. die Notfälle)', '1'],
  ['15/12/2026', 'to run', 'English', 'laufen', 'German', 'laufen', '', 'verb', 'laufen: lief, ist gelaufen', '2'],
  ['16/12/2026', 'the regular routine', 'English', 'Die gewohnte Routine', 'German', 'Die gewohnte Routine', '', 'adjective, noun', 'gewohnt; die Routine', '1'],
  ['16/12/2026', 'verfolgt', 'German', 'pursued', 'English', 'verfolgt', '', 'verb', 'verfolgen: verfolgte, hat verfolgt – Präsens or Imperativ (verfolgt)', '1'],
  ['17/12/2026', 'to hand over', 'English', 'übergeben', 'German', 'übergeben', '', 'verb', 'übergeben: übergab, hat übergeben', '1'],
  ['17/12/2026', 'sammeln', 'German', 'to collect', 'English', '', '', 'verb', 'sammeln: sammelte, hat gesammelt', '1'],
  ['26/12/2026', 'zusammenhalten', 'German', 'to stick together', 'English', '', '', 'verb', 'zusammenhalten: hielt zusammen, hat zusammengehalten', '1'],
  ['26/12/2026', 'to arrive', 'English', 'ankommen', 'German', 'ankommen', '', 'verb', 'ankommen: kam an, ist angekommen', '1'],
  ['17/12/2026', 'das Glück haben', 'German', 'to be lucky', 'English', '', '', 'noun', '', '1'],
]};

const translated = { name: 'B1 Chapter 32', hidden: false, rows: [
  ['German', 'English', 'Type', 'Plural / Forms', 'Example', 'Example English', 'Opposite', 'Notes'],
  ['die Frage', 'question', 'Noun', 'die Fragen', 'Ich habe eine Frage.', 'I have a question.', 'die Antwort = answer', ''],
  ['sprechen', 'to speak', 'Verb', '', 'Ein anderer Satz.', 'Another sentence.', '', ''],
  ['oft', 'often', 'Adverb', '', 'Ich lese oft.', 'I often read.', 'selten = rarely; nie = never', ''],
  ['selten', 'rarely', 'Adverb', '', 'Selten.', '', '', ''],
]};
const translated2 = { name: 'B1 Chapter 33', hidden: false, rows: [
  ['German', 'English', 'Gegenteil'], ['oft', 'often', 'x = y'], ['selten', 'rarely', ' oft '], ['sprechen', 'to speak', 'schweigen'],
]};
const opposites = ['', ';', ' ; ', 'neu = new; jung = young', 'fleißig', 'a=b=c', '=b', '==a==b', ' = b', 'a=', 'a =  ', ';;a;;b;', 'a\n = b', '\u00a0a\u00a0=\tb', 'a = b ;'];
const translated3 = { name: 'B1 Chapter 34', hidden: false, rows: [
  ['German', 'English', 'Type', 'Example', 'Example English', 'Similar', 'Opposite', 'Notes'],
  ['beginnen', 'to begin', 'Verb', '', '', 'anfangen = to begin; starten = to start', 'enden = to end', 'x'], ['oft', 'often', 'Adverb', '', '', 'häufig = frequently', '', ''],
]};
const translated4 = { name: 'B1 Chapter 35', hidden: false, rows: [
  ['German', 'English', 'Synonyme'], ['beginnen', 'to begin', 'y'], ['selten', 'rarely', 'kaum'],
]};
const translated5 = { name: 'B1 Chapter 36', hidden: false, rows: [['German', 'English', 'Alternatives'], ['nie', 'never', 'niemals = never']] };
const sheets = [start, hidden, hidden2, chapter1, chapter2, nvv, template, notVocab];
const paritySheets = sheets.concat(translated, translated2, translated3, translated4, translated5);
const extra = [{ sheet: wortbar, spreadsheetID: 'WORTBAR' }];

const verbRows = [
  ['sprechen', 'spricht · sprach · hat gesprochen'],
  ['abhängen von (+ Dat.)', 'hängt ab · hing ab · hat abgehangen'],
  ['sich auseinandersetzen mit (+ Dat.)', 'setzt sich auseinander · setzte sich auseinander · hat sich auseinandergesetzt'],
  ['spazieren gehen', 'geht spazieren · ging spazieren · ist spazieren gegangen'],
  ['sein', 'ist · war · ist gewesen'], ['können', 'kann · konnte · hat gekonnt'], ['arbeiten', 'arbeitet · arbeitete · hat gearbeitet'],
  ['halten', 'hält · hielt · hat gehalten'], ['lesen', 'liest · las · hat gelesen'], ['fahren', 'fährt · fuhr · ist gefahren'],
  ['öffnen', 'öffnet · öffnete · hat geöffnet'], ['sich ändern', 'ändert sich · änderte sich · hat sich geändert'],
  ['wissen', 'weiß · wusste · hat gewusst'], ['denken', 'denkt · dachte · hat gedacht'], ['sammeln', 'sammelt · sammelte · hat gesammelt'],
  ['tanzen', 'tanzt · tanzte · hat getanzt'], ['wehtun', 'tut weh · tat weh · hat wehgetan'], ['jdm. etw. vorwerfen', 'wirft vor · warf vor · hat vorgeworfen'],
  ['verbrennen', 'verbrennt · verbrannte · hat verbrannt'], ['rennen', 'rennt · rannte · ist gerannt'], ['atmen', 'atmet · atmete · hat geatmet'],
  ['Rad fahren', 'fährt Rad · fuhr Rad · ist Rad gefahren'], ['sich freuen auf / über (+ Akk.)', 'freut sich · freute sich · hat sich gefreut'],
  ['ändern', 'ändert · änderte · hat geändert'], ['tun', 'tut · tat · hat getan'], ['haben', 'hat · hatte · hat gehabt'],
  ['werden', 'wird · wurde · ist geworden'], ['mögen', 'mag · mochte · hat gemocht'], ['wandern', 'wandert · wanderte · ist gewandert'],
  ['küssen', 'küsst · küsste · hat geküsst'], ['heißen', 'heißt · hieß · hat geheißen'], ['senden', 'sendet · sandte · hat gesandt'],
  ['nehmen', 'nimmt · nahm · hat genommen'], ['laufen', 'läuft · lief · ist gelaufen'], ['kaputt', 'x · y · z'], ['gehen', 'geht · ging'],
  ['schwimmen …', 'schwimmt · schwamm · ist geschwommen'], ['es gibt', 'gibt · gab · hat gegeben'], ['rechnen', 'rechnet · rechnete · hat gerechnet'],
  ['zusammenhalten', 'zusammenhaltet · hielt zusammen · hat zusammengehalten'], ['sich überlegen', 'überlegt sich · überlegte sich · hat sich überlegt'],
  ['umgehen mit (+ Dat.)', 'geht um · ging um · ist umgegangen'], ['schwerfallen', 'fällt schwer · fiel schwer · ist schwergefallen'],
  ['aufhören', 'hört · hörte auf · hat aufgehört'], ['Ski fahren', 'fährt Ski · fuhr Ski · ist Ski gefahren'], ['anfangen', 'fängt an · fing an · hat angefangen'], ['bekommen', 'bekommt · bekam · hat bekommen'],
  ['sich vorstellen', 'stellt sich vor · stellte sich vor · hat sich vorgestellt', 'to imagine'], ['sich vorstellen', 'stellt sich vor · stellte sich vor · hat sich vorgestellt', 'to introduce oneself'],
  ['sich merken', 'merkt sich · merkte sich · hat sich gemerkt', 'to remember'], ['sich etw. gönnen', 'gönnt sich · gönnte sich · hat sich gegönnt', 'to treat oneself to'],
  ['sprechen über (+ Akk.)', 'spricht über · sprach über · hat gesprochen über', 'to talk about, to speak'], ['nachdenken über (+ Akk.)', 'denkt nach · dachte nach · hat nachgedacht', 'to think about'],
].map(([german, forms, english]) => ({ id: german.toLowerCase().split(/\s+/).filter(Boolean).join(' '), german, english: english || 'x', type: 'Verb', forms, example: '', notes: '', chapters: ['c'] }));

const wikitext = [
  `== sprechen ({{Sprache|Deutsch}}) ==
=== {{Wortart|Verb|Deutsch}} ===
{{Deutsch Verb Übersicht
|Präsens_ich=spreche
|Präsens_du=sprichst
|Präsens_er, sie, es=spricht
|Präteritum_ich=sprach
|Partizip II=gesprochen
|Konjunktiv II_ich=spräche
|Imperativ Singular=sprich!
|Imperativ Plural=sprecht!
|Hilfsverb=haben
}}
{{Bedeutungen}}
== sprechen ({{Sprache|Englisch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=WRONG
}}`,
  `== abhängen ({{Sprache|Deutsch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=hänge ab
|Präsens_du=hängst ab
|Präsens_er, sie, es=hängt ab
|Präteritum_ich=hing ab, hängte ab
|Partizip II=abgehangen<ref>x</ref>
|Konjunktiv II_ich=hinge ab
|Imperativ Singular=häng ab!, hänge ab!
|Bemerkung=[[Wort|Anzeige]] und {{Ü|en|x}}
}}`,
  `== Haus ({{Sprache|Deutsch}}) ==
{{Deutsch Substantiv Übersicht
|Genus=n
}}`,
  `== sich ändern ({{Sprache|Deutsch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=ändere mich
|Präsens_du=änderst dich
|Präsens_er, sie, es=ändert sich
|Präteritum_ich=änderte mich
|Partizip II=geändert
|Konjunktiv II_ich=—
|Imperativ Singular=ändere dich!
|Imperativ Singular=ändre dich!
}}`,
];

// Translations that exercise every branch of EnglishVerb: [translation, German infinitive, slot]
const englishVerbs = [
  ['to talk about', 'sprechen', 'slot'], ['to last, to take (time)', 'dauern', ''], ['to have / show understanding', 'haben', ''], ['to no longer apply', 'entfallen', ''],
  ['to deliberately ignore', 'x', ''], ['to apply for', 'bewerben', 'slot'], ['to rely on', 'verlassen', 'slot'], ['to wait and see', 'abwarten', ''], ['to be', 'sein', ''],
  ["to change one's mind", 'x', ''], ['to enjoy oneself', 'amüsieren', ''], ['to lie', 'lügen', ''], ['to lie', 'liegen', ''], ['to lie to', 'belügen', 'slot'], ['to relay', 'x', ''],
  ['to rewrite', 'x', ''], ['to withdraw', 'x', ''], ['to misunderstand', 'x', ''], ['to uphold', 'x', ''], ['to undo', 'x', ''], ['to carry', 'tragen', ''], ['to play', 'spielen', ''],
  ['to stop', 'x', ''], ['to visit', 'x', ''], ['to travel', 'x', ''], ['to fix', 'x', ''], ['to watch', 'x', ''], ['to go', 'gehen', ''], ['to buzz', 'x', ''], ['to agree', 'x', ''],
  ['can, to be able to', 'können', ''], ['must', 'müssen', ''], ['may', 'dürfen', ''], ['should', 'sollen', ''], ['would like', 'möchten', ''], ['to want', 'wollen', ''],
  ['', 'x', ''], ['(rare)', 'x', ''], ['to', 'x', ''], ['...', 'x', ''], ['To Speak', 'x', ''], [' ; to run;to jog', 'x', ''], ['to and', 'x', ''], ['to constructor', 'x', ''], ['to y', 'x', ''], ['to pay (for)', 'x', 'slot'],
].concat(('arise awake bear beat become begin bend bet bind bite bleed blow break breed bring broadcast build burst buy catch choose cling come cost creep cut deal dig do draw '
  + 'drink drive eat fall feed feel fight find flee fly forbid forecast foresee forget forgive freeze get give grind grow hang have hear hide hit hold hurt keep kneel know lay lead leave '
  + 'lend let light lose make mean meet overcome prove put quit read ride ring rise say see seek sell send set sew shake shine shoot show shrink shut sightsee sing sink sit sleep slide speak '
  + 'speed spend spin split spread spring stand steal stick sting stink strike strive swear sweep swell swim swing take teach tear tell think throw understand upset wake wear weave weep win wind write '
  + 'admit cancel commit compel control counsel enrol equip format fulfil label level model occur omit patrol permit prefer program rebel refer regret signal submit transfer unplug')
  .split(' ').map((v) => ['to ' + v, 'x', '']));

module.exports = { opposites, englishVerbs, paritySheets, sheets, extra, verbRows, wikitext, wortbar, chapter1 };
