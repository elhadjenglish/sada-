// Reproducible recognition test set for Speaking Rush (SIMULATED recogniser output, not audio).
//
// Each case is what a phone recogniser returns (up to 5 guesses + confidence) for a known utterance. The patterns are
// modelled on how Android/Chrome speech recognition behaves for single English words: case variants and homophones
// in the guesses, digits for numbers, names for short unclear words, a confidence for the first guess only (or none),
// plurals added to isolated nouns, phrase onsets cut off.
//
// These cases test the JUDGING LOGIC on known inputs. They do NOT measure real-world accuracy: that needs real
// speech (see the on-phone Speech check, docs/SPEECH_RECOGNITION.md).
//
// said:
//   target        the learner said the target correctly
//   close         a vowel-only slip the game rewards as Close by design (ship -> sheep)
//   wrong         the learner said another word: the twin, the practised contrast error, or something unrelated
//   noise         nothing / a cough / "um"
//   unverifiable  one unconfident guess: what was really said cannot be known from text (the "Ben" case)
// mode: free (Free Play / Sound / Learn stages: no decoy) | twins (Worlds Twins: the twin falls beside the target)

export const CORPUS = [
  // ---------------- P / B: Twins
  { id: 'pb1', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'target', alts: ['pull', 'Pull', 'pool', 'Paul', 'bull'], conf: [0.93] },
  { id: 'pb2', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'target', alts: ['Paul', 'pull', 'pole'], conf: [0.62] },
  { id: 'pb3', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'target', alts: ['bull', 'pull', 'Bull'], conf: [0.55] },
  { id: 'pb4', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'unverifiable', alts: ['bull'], conf: [] },
  { id: 'pb5', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'wrong', alts: ['bull', 'Bull', 'bowl', 'boule'], conf: [0.9] },
  { id: 'pb6', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'wrong', alts: ['bull', 'pull', 'bowl'], conf: [0.86] },
  { id: 'pb7', cat: 'pb', mode: 'twins', target: 'pack', rival: 'back', said: 'target', alts: ['pack', 'Pac', 'pak', 'back'], conf: [0.88] },
  { id: 'pb8', cat: 'pb', mode: 'twins', target: 'pack', rival: 'back', said: 'target', alts: ['back', 'pack'], conf: [] },
  { id: 'pb9', cat: 'pb', mode: 'twins', target: 'pack', rival: 'back', said: 'wrong', alts: ['back', 'Back', 'bag'], conf: [0.91] },
  { id: 'pb10', cat: 'pb', mode: 'twins', target: 'pack', rival: 'back', said: 'unverifiable', alts: ['Ben'], conf: [] },
  { id: 'pb11', cat: 'pb', mode: 'twins', target: 'pin', rival: 'bin', said: 'target', alts: ['pin', 'Pinn', 'pen'], conf: [0.9] },
  { id: 'pb12', cat: 'pb', mode: 'twins', target: 'pin', rival: 'bin', said: 'wrong', alts: ['bin', 'been', 'Ben'], conf: [0.85] },
  { id: 'pb13', cat: 'pb', mode: 'twins', target: 'pear', rival: 'bear', said: 'target', alts: ['pair', 'pear', 'pare'], conf: [0.92], accept: ['pair', 'pare'] },
  { id: 'pb14', cat: 'pb', mode: 'twins', target: 'bear', rival: 'pear', said: 'target', alts: ['bear', 'bare', 'Bayer'], conf: [0.9], accept: ['bare'] },
  { id: 'pb15', cat: 'pb', mode: 'twins', target: 'path', rival: 'bath', said: 'wrong', alts: ['bath', 'Bath', 'baths'], conf: [0.88] },
  { id: 'pb16', cat: 'pb', mode: 'twins', target: 'bin', rival: 'pin', said: 'target', alts: ['bin', 'been', 'Ben'], conf: [] },
  // ---------------- P / B: Sound and Free Play (no decoy on screen)
  { id: 'pb20', cat: 'pb', mode: 'free', target: 'pen', said: 'target', alts: ['pen', 'Penn', 'pan'], conf: [0.9] },
  { id: 'pb21', cat: 'pb', mode: 'free', target: 'pen', said: 'target', alts: ['Penn'], conf: [0.7] },
  { id: 'pb22', cat: 'pb', mode: 'free', target: 'pen', said: 'unverifiable', alts: ['Ben'], conf: [] },
  { id: 'pb23', cat: 'pb', mode: 'free', target: 'pen', said: 'wrong', alts: ['Ben', 'been', 'bin', 'Benn'], conf: [] },
  { id: 'pb24', cat: 'pb', mode: 'free', target: 'pen', said: 'wrong', alts: ['Ben'], conf: [0.9] },
  { id: 'pb25', cat: 'pb', mode: 'free', target: 'park', said: 'target', alts: ['park', 'Park', 'parked'], conf: [0.9] },
  { id: 'pb26', cat: 'pb', mode: 'free', target: 'paper', said: 'target', alts: ['paper', 'pepper'], conf: [0.86] },
  { id: 'pb27', cat: 'pb', mode: 'free', target: 'happy', said: 'target', alts: ['happy'], conf: [0.95] },
  { id: 'pb28', cat: 'pb', mode: 'free', target: 'pop', said: 'wrong', alts: ['Bob', 'bob', 'Bop'], conf: [0.8] },
  // ---------------- V / F
  { id: 'vf1', cat: 'vf', mode: 'twins', target: 'van', rival: 'fan', said: 'target', alts: ['van', 'Van', 'vin'], conf: [0.9] },
  { id: 'vf2', cat: 'vf', mode: 'twins', target: 'van', rival: 'fan', said: 'wrong', alts: ['fan', 'Fan', 'fun'], conf: [0.87] },
  { id: 'vf3', cat: 'vf', mode: 'twins', target: 'van', rival: 'fan', said: 'target', alts: ['fan', 'van'], conf: [] },
  { id: 'vf4', cat: 'vf', mode: 'twins', target: 'vine', rival: 'fine', said: 'target', alts: ['vine', 'Vine', 'fine'], conf: [0.8] },
  { id: 'vf5', cat: 'vf', mode: 'twins', target: 'view', rival: 'few', said: 'wrong', alts: ['few', 'phew', 'view'], conf: [0.9] },
  { id: 'vf6', cat: 'vf', mode: 'twins', target: 'leave', rival: 'leaf', rivalRule: 'close', said: 'close', alts: ['leaf'], conf: [0.9] },
  { id: 'vf7', cat: 'vf', mode: 'twins', target: 'leave', rival: 'leaf', rivalRule: 'close', said: 'target', alts: ['leave', 'leaves'], conf: [0.9] },
  { id: 'vf8', cat: 'vf', mode: 'twins', target: 'fast', rival: 'vast', said: 'unverifiable', alts: ['vast'], conf: [] },
  { id: 'vf10', cat: 'vf', mode: 'free', target: 'very', said: 'target', alts: ['very', 'Vary', 'ferry'], conf: [0.9] },
  { id: 'vf11', cat: 'vf', mode: 'free', target: 'very', said: 'wrong', alts: ['ferry', 'fairy', 'Ferry'], conf: [0.9] },
  { id: 'vf12', cat: 'vf', mode: 'free', target: 'five', said: 'target', alts: ['5'], conf: [0.92] },
  { id: 'vf13', cat: 'vf', mode: 'free', target: 'seven', said: 'target', alts: ['7', 'seven'], conf: [0.9] },
  { id: 'vf14', cat: 'vf', mode: 'free', target: 'vegetable', said: 'target', alts: ['vegetables', 'vegetable'], conf: [0.9] },
  { id: 'vf15', cat: 'vf', mode: 'free', target: 'love', said: 'target', alts: ['love', 'Love', 'laugh'], conf: [0.9] },
  { id: 'vf16', cat: 'vf', mode: 'free', target: 'river', said: 'target', alts: ['river', 'rivers'], conf: [0.9] },
  // ---------------- TH
  { id: 'th1', cat: 'th', mode: 'twins', target: 'thick', rival: 'sick', said: 'wrong', alts: ['sick', 'Sick', 'sec'], conf: [0.9] },
  { id: 'th2', cat: 'th', mode: 'twins', target: 'three', rival: 'tree', said: 'target', alts: ['3', 'three', 'tree'], conf: [0.9] },
  { id: 'th3', cat: 'th', mode: 'twins', target: 'three', rival: 'tree', said: 'wrong', alts: ['tree', 'Tree', 'trees'], conf: [0.9] },
  { id: 'th4', cat: 'th', mode: 'twins', target: 'thin', rival: 'tin', said: 'target', alts: ['thin', 'Finn', 'fin'], conf: [0.6] },
  { id: 'th5', cat: 'th', mode: 'twins', target: 'thirst', rival: 'first', said: 'wrong', alts: ['first', '1st'], conf: [0.9] },
  { id: 'th6', cat: 'th', mode: 'twins', target: 'thank', rival: 'tank', said: 'unverifiable', alts: ['tank'], conf: [] },
  { id: 'th7', cat: 'th', mode: 'twins', target: 'thank', rival: 'tank', said: 'target', alts: ['thank', 'Thank', 'tank'], conf: [0.84] },
  { id: 'th10', cat: 'th', mode: 'free', target: 'think', said: 'target', alts: ['think', 'thing', 'sink'], conf: [0.88] },
  { id: 'th11', cat: 'th', mode: 'free', target: 'think', said: 'wrong', alts: ['sink', 'Sink', 'zinc'], conf: [0.85] },
  { id: 'th12', cat: 'th', mode: 'free', target: 'month', said: 'target', alts: ['months', 'month'], conf: [0.9] },
  { id: 'th13', cat: 'th', mode: 'free', target: 'thousand', said: 'target', alts: ['1000'], conf: [0.9] },
  { id: 'th14', cat: 'th', mode: 'free', target: 'sixth', said: 'target', alts: ['6th', 'sixth'], conf: [0.9] },
  { id: 'th15', cat: 'th', mode: 'free', target: 'weather', said: 'target', alts: ['whether', 'weather'], conf: [0.9], accept: ['whether'] },
  { id: 'th16', cat: 'th', mode: 'free', target: 'mother', said: 'target', alts: ['mother', 'Mother', 'mothers'], conf: [0.92] },
  { id: 'th17', cat: 'th', mode: 'free', target: 'teeth', said: 'wrong', alts: ['tease', 'teas', 'T'], conf: [0.82] },
  // ---------------- short words
  { id: 'sh1', cat: 'short', mode: 'free', target: 'tea', said: 'target', alts: ['T', 'tea', 'tee'], conf: [0.9] },
  { id: 'sh2', cat: 'short', mode: 'free', target: 'cup', said: 'close', alts: ['cop', 'cup'], conf: [0.7] },
  { id: 'sh3', cat: 'short', mode: 'free', target: 'bus', said: 'target', alts: ['bus', 'buzz'], conf: [0.9] },
  { id: 'sh4', cat: 'short', mode: 'free', target: 'egg', said: 'target', alts: ['egg', 'ag'], conf: [0.88] },
  { id: 'sh5', cat: 'short', mode: 'free', target: 'cup', said: 'wrong', alts: ['cake', 'cape'], conf: [0.9] },
  { id: 'sh6', cat: 'short', mode: 'free', target: 'map', said: 'unverifiable', alts: ['Matt'], conf: [] },
  { id: 'sh7', cat: 'short', mode: 'free', target: 'go', said: 'target', alts: ['go', 'Go', 'goal'], conf: [0.8] },
  { id: 'sh8', cat: 'short', mode: 'free', target: 'shy', said: 'target', alts: ['Shy', 'shy', 'Shai'], conf: [] },
  { id: 'sh9', cat: 'short', mode: 'free', target: 'fish', said: 'target', alts: ['fish', 'Fisher'], conf: [0.94] },
  // ---------------- similar sounding (vowels)
  { id: 'si1', cat: 'similar', mode: 'free', target: 'ship', said: 'close', alts: ['sheep', 'Sheep', 'ship'], conf: [0.9] },
  { id: 'si2', cat: 'similar', mode: 'free', target: 'seat', said: 'target', alts: ['seat', 'sit', 'sheet'], conf: [0.9] },
  { id: 'si3', cat: 'similar', mode: 'free', target: 'bed', said: 'close', alts: ['bad', 'bed'], conf: [0.8] },
  { id: 'si4', cat: 'similar', mode: 'free', target: 'sit', said: 'close', alts: ['set', 'sit'], conf: [0.6] },
  { id: 'si5', cat: 'similar', mode: 'free', target: 'week', said: 'target', alts: ['weak', 'week'], conf: [0.9], accept: ['weak'] },
  // ---------------- phrases (start and end of the phrase)
  { id: 'ph1', cat: 'phrase', mode: 'free', target: "I'm hungry", said: 'target', alts: ['I am hungry'], conf: [0.9] },
  { id: 'ph2', cat: 'phrase', mode: 'free', target: "I'm proud of you", said: 'target', alts: ['proud of you'], conf: [0.85] },
  { id: 'ph3', cat: 'phrase', mode: 'free', target: "don't worry", said: 'target', alts: ["don't worry", 'do not worry'], conf: [0.9] },
  { id: 'ph4', cat: 'phrase', mode: 'free', target: "don't worry", said: 'wrong', alts: ["don't hurry", 'do not hurry'], conf: [0.9] },
  { id: 'ph5', cat: 'phrase', mode: 'free', target: 'a piece of cake', said: 'target', alts: ['piece of cake', 'a piece of cake'], conf: [0.9] },
  { id: 'ph6', cat: 'phrase', mode: 'free', target: 'a piece of cake', said: 'wrong', alts: ['a bees of cake'], conf: [0.8] },
  // ---------------- long words split or bent by the recogniser
  { id: 'lw1', cat: 'long', mode: 'free', target: 'pronunciation', said: 'target', alts: ['pronunciation'], conf: [0.9] },
  { id: 'lw2', cat: 'long', mode: 'free', target: 'environment', said: 'target', alts: ['environments', 'environment'], conf: [0.93] },
  { id: 'lw3', cat: 'long', mode: 'free', target: 'comfortable', said: 'target', alts: ['comfortable', 'come for table'], conf: [0.9] },
  { id: 'lw4', cat: 'long', mode: 'free', target: 'vulnerable', said: 'wrong', alts: ['honorable', 'Honorable'], conf: [0.7] },
  // ---------------- unrelated words, and a target hidden in the 5th guess
  { id: 'un1', cat: 'unrelated', mode: 'free', target: 'banana', said: 'wrong', alts: ['pen', 'pan', 'pin', 'Ben', 'banana'], conf: [0.9] },
  { id: 'un2', cat: 'unrelated', mode: 'free', target: 'pen', said: 'wrong', alts: ['hello', 'Hello', 'hallo'], conf: [0.92] },
  { id: 'un3', cat: 'unrelated', mode: 'free', target: 'pen', said: 'wrong', alts: ['hello', 'Hello', 'hallow', 'hollow'], conf: [] },
  { id: 'un4', cat: 'unrelated', mode: 'free', target: 'pen', said: 'unverifiable', alts: ['Kevin'], conf: [] },
  { id: 'un5', cat: 'unrelated', mode: 'free', target: 'apple', said: 'wrong', alts: ['orange', 'oranges'], conf: [] },
  { id: 'un6', cat: 'unrelated', mode: 'free', target: 'street', said: 'wrong', alts: ['banana', 'bandana', 'Ben', 'street'], conf: [0.88] },
  // ---------------- known limits of judging from text (kept in the set on purpose: no text rule can get these right)
  // correct speech that the recogniser confidently writes as the twin: still Wrong (only audio-level scoring could fix it)
  { id: 'lim1', cat: 'pb', mode: 'twins', target: 'pull', rival: 'bull', said: 'target', alts: ['bull', 'Bull'], conf: [0.85] },
  { id: 'lim2', cat: 'th', mode: 'free', target: 'three', said: 'target', alts: ['tree', 'trees'], conf: [0.8] },
  // a real mistake that comes back as ONE unconfident guess: now "not sure, again" instead of Wrong (missed mistake)
  { id: 'lim3', cat: 'pb', mode: 'free', target: 'pen', said: 'wrong', alts: ['Ben'], conf: [] },
  { id: 'lim4', cat: 'vf', mode: 'twins', target: 'van', rival: 'fan', said: 'wrong', alts: ['fan'], conf: [] },
  // ---------------- noise and empty results
  { id: 'no1', cat: 'noise', mode: 'free', target: 'pen', said: 'noise', alts: [], conf: [] },
  { id: 'no2', cat: 'noise', mode: 'free', target: 'pen', said: 'noise', alts: [''], conf: [] },
  { id: 'no3', cat: 'noise', mode: 'free', target: 'pen', said: 'noise', alts: ['uh'], conf: [0.2] },
  { id: 'no4', cat: 'noise', mode: 'free', target: 'pen', said: 'noise', alts: ['um'], conf: [] },
  { id: 'no5', cat: 'noise', mode: 'free', target: 'three', said: 'noise', alts: ['hmm'], conf: [0.6] },
  { id: 'no6', cat: 'noise', mode: 'twins', target: 'pull', rival: 'bull', said: 'noise', alts: ['the'], conf: [0.3] },
];
