// The topic catalogue: eight subjects across the six secondary-school levels (JSS1 to SS3), following the shape of the
// Nigerian national curriculum (NERDC basic education for JSS, senior secondary for SS) and the WAEC/NECO syllabuses.
//
// Written from general knowledge of those syllabuses, NOT copied from an official document. A Nigerian teacher of each
// subject should review it before students rely on it. Edit this file to change the catalogue: the server syncs it into
// the database on start-up (new topics are added, renamed ones updated, removed ones retired, never deleted).
//
// Names inside a list are separated by ";" so they may contain commas. Do not put ";" inside a name.

export const LEVELS = ['jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Readonly<Record<Level, string>> = { jss1: 'JSS 1', jss2: 'JSS 2', jss3: 'JSS 3', ss1: 'SS 1', ss2: 'SS 2', ss3: 'SS 3' };

export interface SubjectSeed {
  readonly id: string;
  readonly name: string;
  /** Shown with the subject when its junior-secondary content is a foundation taken from another school subject. */
  readonly note: string | null;
  readonly levels: Readonly<Record<Level, string>>;
}

export const SUBJECTS: readonly SubjectSeed[] = [
  {
    id: 'mathematics',
    name: 'Mathematics',
    note: null,
    levels: {
      jss1: 'Whole numbers and place value; Factors, multiples, HCF and LCM; Fractions; Decimals and approximation; Percentages; Ratio, rate and proportion; Directed numbers; Simple indices; Algebraic expressions; Simple equations; Lines, angles and polygons; Perimeter and area of plane shapes; Data collection and presentation; Number bases',
      jss2: 'Number bases and conversion; Indices and standard form; Sets; Algebraic expressions and factorisation; Linear equations and inequalities; Simultaneous linear equations; Coordinates and graphs of linear equations; Angles in parallel lines, triangles and polygons; Construction; Pythagoras theorem; Area and volume of solids; Mean, median and mode; Introduction to probability',
      jss3: 'Patterns and sequences; Quadratic expressions and factorisation; Variation; Change of subject of a formula; Logarithms; Trigonometric ratios of right-angled triangles; Bearings and loci; Similarity and congruence; Circles and angle properties; Surface area and volume of solids; Grouped data and histograms; Probability',
      ss1: 'Number bases; Modular arithmetic; Indices; Logarithms; Surds; Sets and Venn diagrams; Quadratic equations and graphs; Simultaneous equations; Variation; Algebraic fractions; Inequalities; Angles and polygons; Trigonometry of right-angled triangles; Frequency distributions; Introduction to probability; Mensuration',
      ss2: 'Arithmetic and geometric progressions; Binomial expansion; Permutation and combination; Coordinate geometry of straight lines; Circle theorems; Sine and cosine rules; Bearings and distances; Matrices and determinants; Linear programming; Vectors; Mean, variance and standard deviation; Compound probability',
      ss3: 'Differentiation; Chain rule; Integration; Maxima and minima; Rates of change; Vectors in two dimensions; Transformation geometry; Cumulative frequency and quartiles; Probability distributions; Loci and constructions; Revision with WAEC and NECO past questions',
    },
  },
  {
    id: 'english',
    name: 'English Language',
    note: null,
    levels: {
      jss1: 'Parts of speech; Tenses; Sentence types and structure; Punctuation and capital letters; Spelling and vocabulary building; Reading comprehension; Narrative and descriptive composition; Informal letter writing; Vowels and consonants; Subject-verb agreement',
      jss2: 'Verbs and their types; Adjectives and adverbs; Prepositions and conjunctions; Active and passive voice; Direct and indirect speech; Comprehension and summary; Formal letter writing; Expository and argumentative essays; Stress and intonation; Figures of speech; Idioms and proverbs',
      jss3: 'Phrases and clauses; Sentence transformation; Concord; Summary writing; Comprehension and inference; Reports and speeches; Debate and article writing; Lexis and structure; Oral English: stress and rhythm; Figures of speech; Idioms and phrasal verbs',
      ss1: 'Essay writing: types and structure; Formal and semi-formal letters; Comprehension and summary; Lexis and structure; Oral English: vowels, consonants and stress; Concord; Figures of speech; Register; Phrases and clauses; Idioms and phrasal verbs; Report and speech writing',
      ss2: 'Argumentative and expository essays; Narrative and descriptive essays; Speech, debate, article and report writing; Summary skills; Comprehension; Oral English: intonation and emphatic stress; Lexis and structure; Register and vocabulary development; Sentence analysis',
      ss3: 'WAEC and NECO essay writing; Summary and comprehension exam skills; Lexis and structure revision; Oral English revision; Concord revision; Figures of speech; Formal letter writing; Past question practice',
    },
  },
  {
    id: 'physics',
    name: 'Physics',
    note: 'JSS 1 to 3 are the physics strands of Basic Science and Technology. Physics is a separate subject from SS 1.',
    levels: {
      jss1: 'Measurement of length, mass and time; States and properties of matter; Forms and sources of energy; Force and its effects; Magnets and magnetism; Heat and temperature',
      jss2: 'Simple machines; Work, energy and power; Pressure; Heat transfer; Reflection of light; Sound; Static electricity; Simple electric circuits',
      jss3: 'Refraction and lenses; Current, voltage and resistance; Electromagnetism; Speed, velocity and acceleration; Introduction to atoms; Sources and uses of energy',
      ss1: 'Measurements and units; Scalars and vectors; Motion: speed, velocity and acceleration; Equations of motion; Newton\'s laws of motion; Equilibrium of forces; Work, energy and power; Simple machines; Pressure and fluids at rest; Temperature and expansion',
      ss2: 'Gas laws; Specific heat capacity and latent heat; Heat transfer; Waves: types and properties; Sound waves; Reflection at mirrors; Refraction and lenses; Optical instruments; Dispersion and colour; Electrostatics; Gravitational field; Projectile motion; Circular motion; Simple harmonic motion',
      ss3: 'Current electricity and Ohm\'s law; Electrical energy and power; Magnetic fields; Electromagnetic induction; Alternating current; Electromagnetic spectrum; Atomic structure and models; Radioactivity and half-life; Nuclear reactions; Photoelectric effect; Semiconductors and diodes; Elasticity and Hooke\'s law; Revision with past questions',
    },
  },
  {
    id: 'chemistry',
    name: 'Chemistry',
    note: 'JSS 1 to 3 are the chemistry strands of Basic Science and Technology. Chemistry is a separate subject from SS 1.',
    levels: {
      jss1: 'Laboratory safety and apparatus; States of matter; Elements, compounds and mixtures; Separation of mixtures; Air and its components; Water: sources, uses and purification',
      jss2: 'Acids, bases and indicators; Physical and chemical changes; Atoms, symbols and formulae; Metals and non-metals; Oxygen and hydrogen; Fuels and energy',
      jss3: 'Atomic structure; Chemical reactions and equations; Rusting and corrosion; Carbon and its compounds; Solutions and solubility; Pollution and chemicals in the home',
      ss1: 'Introduction to chemistry; Particulate nature of matter; Separation techniques; Atomic structure; Periodic table; Chemical bonding; Chemical formulae and equations; Air and water; Acids, bases and salts; Kinetic theory of gases',
      ss2: 'The mole and stoichiometry; Gas laws; Energy changes in reactions; Rates of chemical reaction; Chemical equilibrium; Electrolysis; Oxidation and reduction; Solubility; Metals and their compounds; Sulphur, nitrogen and the halogens',
      ss3: 'Alkanes, alkenes and alkynes; Alkanols, alkanoic acids and esters; Polymers, fats, oils and soaps; Carbohydrates and proteins; Petroleum; Electrochemistry; Chemical industries; Environmental chemistry; Qualitative analysis; Volumetric analysis; Revision with past questions',
    },
  },
  {
    id: 'biology',
    name: 'Biology',
    note: 'JSS 1 to 3 are the biology strands of Basic Science and Technology. Biology is a separate subject from SS 1.',
    levels: {
      jss1: 'Characteristics of living things; Cells: the basic unit of life; Classification of living things; Parts of a flowering plant; Food classes and a balanced diet; The digestive system',
      jss2: 'Reproduction in plants; Reproduction in humans; The circulatory system; The respiratory system; Excretion; The skeleton and movement; Habitats and ecosystems; Food chains and food webs',
      jss3: 'Heredity and variation; Common diseases and prevention; Drugs and drug abuse; Pests and conservation; Adaptation; Environmental pollution; Photosynthesis',
      ss1: 'Introduction to biology; Cell structure and function; Levels of organisation; Classification of living organisms; Nutrition in plants and animals; Transport systems; Respiration; Excretion; Support and movement',
      ss2: 'The ecosystem and ecological factors; Nutrient cycles; Populations and communities; Reproduction in plants and animals; Growth and development; The nervous system and sense organs; Hormones and homeostasis; Microorganisms',
      ss3: 'Genetics and Mendel\'s laws; Variation; Evolution; Adaptation; Conservation of natural resources; Parasitism and disease; Humans and the environment; Biotechnology; Revision with past questions',
    },
  },
  {
    id: 'crs',
    name: 'Christian Religious Studies',
    note: 'Islamic Religious Studies is a separate subject and is not included here.',
    levels: {
      jss1: 'God\'s creation of the world; Creation of man and woman; Sin and its consequences; Noah and the flood; The call of Abraham; The faith of Abraham; Isaac and Jacob; The story of Joseph; Obedience to God; The Bible: books and versions',
      jss2: 'Moses and the exodus; The Passover; The Ten Commandments; Joshua and the crossing of the Jordan; Gideon, Deborah and Samson; Samuel and Eli; Saul and David; Solomon; The prophet Elijah',
      jss3: 'The birth of Jesus; The baptism and temptation of Jesus; The calling of the disciples; The parables of Jesus; The miracles of Jesus; The Sermon on the Mount; The death and resurrection of Jesus; The Holy Spirit and Pentecost; The early church; Paul\'s missionary journeys',
      ss1: 'The Bible and its message; Creation and the fall of man; Covenants: Noah, Abraham and Moses; Leadership: Moses and Joshua; Kingship: Saul, David and Solomon; The prophets: Elijah and Amos; The prophets: Hosea and Isaiah',
      ss2: 'The birth and early life of Jesus; The ministry of Jesus; The parables; The miracles; The Sermon on the Mount; Discipleship; The passion, death and resurrection of Jesus; The Holy Spirit; The early church in Acts; The ministry of Paul',
      ss3: 'Love and forgiveness; Marriage and family life; Honesty, corruption and leadership; Christian giving and stewardship; Christians and the state; Drug abuse and moral issues; The epistles: faith and works; The second coming of Christ; Revision with past questions',
    },
  },
  {
    id: 'literature',
    name: 'Literature in English',
    note: 'JSS 1 to 3 are the literature component of English Studies. Literature in English is a separate subject from SS 1. WAEC and NECO change the set texts, so the exam list for the current year must be checked.',
    levels: {
      jss1: 'What is literature; The three genres: prose, poetry and drama; Plot, character and setting in a story; Rhyme and rhythm in simple poems; Oral literature: folktales, proverbs and riddles; Reading and acting a short play',
      jss2: 'Narrative techniques; Poetic devices; Characters and characterisation in drama; Stage and performance; Themes in stories and poems; Oral literature and traditional values',
      jss3: 'Appreciating prose; Appreciating poetry; Appreciating drama; Figures of speech in poems; Theme and message; Writing a book review; Dramatising a scene',
      ss1: 'Introduction to literary appreciation; Genres of literature; Literary terms; Figures of speech; Elements of prose; Types of poetry: lyric, ode, elegy and sonnet; Types of drama: tragedy and comedy; Theme and structure in poetry',
      ss2: 'Narrative technique and point of view; Dramatic techniques; Diction, imagery and tone in poetry; African and non-African literature compared; Character and characterisation; Setting and atmosphere; Set text study: prose; Set text study: drama; Set text study: poetry',
      ss3: 'Set texts: prose (current WAEC and NECO list); Set texts: drama (current list); Set texts: poetry (current list); Unseen poem appreciation; Unseen prose appreciation; Writing literary appreciation essays; Exam technique and past questions',
    },
  },
  {
    id: 'government',
    name: 'Government',
    note: 'JSS 1 to 3 are the civic education and social studies foundation for Government. Government is a separate subject from SS 1.',
    levels: {
      jss1: 'Citizenship and national identity; National symbols and pledge; Rights and duties of a citizen; Rule of law; The constitution; Democracy and its values; Political participation',
      jss2: 'The arms of government; Federalism in Nigeria; Local government; Elections and voting; Political parties; Human rights and their protection; Leadership and followership',
      jss3: 'The constitution and law making; Pre-colonial political systems; Colonial administration; National development; Corruption and its effects; Peace and conflict resolution; ECOWAS and the African Union',
      ss1: 'Basic concepts: government, state, power, authority and legitimacy; Sovereignty; Forms of government; Constitutions and their types; Arms of government; Separation of powers; Rule of law; Democracy; Political ideologies; Citizenship; Pre-colonial political systems: Hausa-Fulani, Yoruba and Igbo',
      ss2: 'Colonial administration and indirect rule; Constitutional development 1914 to 1999; Nationalism and nationalist movements; Political parties and party systems; Electoral systems and INEC; Pressure groups; Public administration and the civil service; Public corporations and commissions; Local government',
      ss3: 'Nigerian federalism; Military rule in Nigeria; Foreign policy of Nigeria; The United Nations, AU, ECOWAS, OPEC and the Commonwealth; Public opinion and the mass media; Corruption and accountability; Rights and duties of citizens; Revision with past questions',
    },
  },
];

export interface TopicSeed {
  readonly id: string;
  readonly subject: string;
  readonly level: Level;
  readonly slug: string;
  readonly name: string;
  readonly position: number;
}

export const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Every topic with its stable id (`subject.level.slug`), in teaching order. */
export function topicSeeds(subjects: readonly SubjectSeed[] = SUBJECTS): TopicSeed[] {
  return subjects.flatMap((subject) =>
    LEVELS.flatMap((level) =>
      subject.levels[level]
        .split(';')
        .map((raw) => raw.trim())
        .filter((name) => name.length > 0)
        .map((name, index) => {
          const slug = slugify(name);
          return { id: `${subject.id}.${level}.${slug}`, subject: subject.id, level, slug, name, position: index + 1 };
        }),
    ),
  );
}
