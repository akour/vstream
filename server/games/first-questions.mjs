/**
 * "Which Came First?" questions. `first` is the one that came first ('a' or 'b');
 * `when` is shown at the reveal. Dates are the commonly cited ones (approximate
 * for prehistory); prefer well-documented facts over trick questions.
 * `ar` holds the same question in Arabic (names, dates as shown, the fact).
 */
export const PACKS = { nature: 'Nature', history: 'History', arab: 'Arab world', tech: 'Tech & internet', games: 'Games', anime: 'Anime & animation', food: 'Food & drink' };
export const PACKS_AR = { nature: 'الطبيعة', history: 'التاريخ', arab: 'العالم العربي', tech: 'التقنية والإنترنت', games: 'الألعاب', anime: 'الأنمي والرسوم', food: 'الأكل والمشروبات' };

export const QUESTIONS = [
  // nature
  { pack: 'nature', a: { name: 'Sharks', emoji: '🦈', when: '~450 million years ago' }, b: { name: 'Dinosaurs', emoji: '🦖', when: '~230 million years ago' }, first: 'a', fact: 'Sharks have outlived five mass extinctions.' ,
    ar: { a: {name: "أسماك القرش", when: "قبل ~450 مليون سنة"}, b: {name: "الديناصورات", when: "قبل ~230 مليون سنة"}, fact: "نجت أسماك القرش من خمسة انقراضات جماعية." } },
  { pack: 'nature', a: { name: 'Trees', emoji: '🌳', when: '~385 million years ago' }, b: { name: 'Sharks', emoji: '🦈', when: '~450 million years ago' }, first: 'b', fact: 'Sharks are older than trees.' ,
    ar: { a: {name: "الأشجار", when: "قبل ~385 مليون سنة"}, b: {name: "أسماك القرش", when: "قبل ~450 مليون سنة"}, fact: "أسماك القرش أقدم من الأشجار." } },
  { pack: 'nature', a: { name: 'Dinosaurs', emoji: '🦖', when: '~230 million years ago' }, b: { name: 'Flowers', emoji: '🌸', when: '~130 million years ago' }, first: 'a', fact: 'Most dinosaurs never saw a flower.' ,
    ar: { a: {name: "الديناصورات", when: "قبل ~230 مليون سنة"}, b: {name: "الأزهار", when: "قبل ~130 مليون سنة"}, fact: "معظم الديناصورات لم ترَ زهرة قط." } },
  { pack: 'nature', a: { name: 'Jellyfish', emoji: '🪼', when: '~500+ million years ago' }, b: { name: 'Dinosaurs', emoji: '🦕', when: '~230 million years ago' }, first: 'a', fact: 'Jellyfish are among the oldest animals with many cells.' ,
    ar: { a: {name: "قناديل البحر", when: "قبل أكثر من ~500 مليون سنة"}, b: {name: "الديناصورات", when: "قبل ~230 مليون سنة"}, fact: "قناديل البحر من أقدم الحيوانات متعددة الخلايا." } },

  // history
  { pack: 'history', a: { name: 'Great Pyramid of Giza', emoji: '🔺', when: '~2560 BC' }, b: { name: 'Last woolly mammoths', emoji: '🦣', when: 'died out ~2000 BC' }, first: 'a', fact: 'Mammoths were still alive when the Great Pyramid was built.' ,
    ar: { a: {name: "الهرم الأكبر في الجيزة", when: "~2560 ق.م"}, b: {name: "آخر الماموث الصوفي", when: "انقرض ~2000 ق.م"}, fact: "كان الماموث لا يزال حيًّا حين بُني الهرم الأكبر." } },
  { pack: 'history', a: { name: 'Cleopatra', emoji: '👑', when: '69–30 BC' }, b: { name: 'Great Pyramid of Giza', emoji: '🔺', when: '~2560 BC' }, first: 'b', fact: 'Cleopatra lived closer in time to the Moon landing than to the building of the Great Pyramid.' ,
    ar: { a: {name: "كليوباترا", when: "69–30 ق.م"}, b: {name: "الهرم الأكبر في الجيزة", when: "~2560 ق.م"}, fact: "عاشت كليوباترا أقرب زمنيًا إلى هبوط الإنسان على القمر منها إلى بناء الهرم الأكبر." } },
  { pack: 'history', a: { name: 'Oxford University', emoji: '🎓', when: 'teaching by 1096' }, b: { name: 'Aztec city Tenochtitlan', emoji: '🏛️', when: 'founded 1325' }, first: 'a', fact: 'Oxford was teaching students two centuries before Tenochtitlan was founded.' ,
    ar: { a: {name: "جامعة أكسفورد", when: "تُدرّس منذ 1096"}, b: {name: "مدينة تينوتشتيتلان", when: "تأسست 1325"}, fact: "كانت أكسفورد تُدرّس الطلاب قبل تأسيس عاصمة الأزتك بقرنين." } },
  { pack: 'history', a: { name: 'Viking raid on Lindisfarne', emoji: '⚔️', when: '793' }, b: { name: 'Oxford University', emoji: '🎓', when: 'teaching by 1096' }, first: 'a', fact: 'The Viking Age is usually dated from the Lindisfarne raid.' ,
    ar: { a: {name: "غارة الفايكنغ على ليندسفارن", when: "793"}, b: {name: "جامعة أكسفورد", when: "تُدرّس منذ 1096"}, fact: "يُؤرَّخ عصر الفايكنغ عادةً بغارة ليندسفارن." } },
  { pack: 'history', a: { name: 'Fax machine', emoji: '📠', when: 'patented 1843' }, b: { name: 'Telephone', emoji: '☎️', when: 'patented 1876' }, first: 'a', fact: 'Alexander Bain patented a fax-like machine 33 years before the telephone.' ,
    ar: { a: {name: "جهاز الفاكس", when: "براءة اختراع 1843"}, b: {name: "الهاتف", when: "براءة اختراع 1876"}, fact: "سجّل ألكسندر بين براءة جهاز يشبه الفاكس قبل الهاتف بـ33 عامًا." } },
  { pack: 'history', a: { name: 'Lighter', emoji: '🔥', when: '1823' }, b: { name: 'Friction match', emoji: '🔥', when: '1826' }, first: 'a', fact: 'Döbereiner\'s lamp, an early lighter, came three years before the friction match.' ,
    ar: { a: {name: "الولّاعة", when: "1823"}, b: {name: "عود الثقاب", when: "1826"}, fact: "جاء مصباح دوبراينر، وهو ولّاعة مبكرة، قبل عود الثقاب بثلاث سنوات." } },
  { pack: 'history', a: { name: 'Steam locomotive', emoji: '🚂', when: '1804' }, b: { name: 'Bicycle', emoji: '🚲', when: '1817' }, first: 'a', fact: 'The first bicycle (the "running machine") had no pedals.' ,
    ar: { a: {name: "قاطرة البخار", when: "1804"}, b: {name: "الدراجة الهوائية", when: "1817"}, fact: "أول دراجة هوائية (\"آلة الركض\") كانت بلا دواسات." } },
  { pack: 'history', a: { name: 'Nintendo', emoji: '🎴', when: 'founded 1889' }, b: { name: 'Ford Motor Company', emoji: '🚗', when: 'founded 1903' }, first: 'a', fact: 'Nintendo started out making playing cards.' ,
    ar: { a: {name: "نينتندو", when: "تأسست 1889"}, b: {name: "شركة فورد للسيارات", when: "تأسست 1903"}, fact: "بدأت نينتندو بصناعة أوراق اللعب." } },

  // Arab world
  { pack: 'arab', a: { name: 'Baghdad (founded)', emoji: '🕌', when: '762' }, b: { name: 'Cairo (founded)', emoji: '🏙️', when: '969' }, first: 'a', fact: 'Caliph al-Mansur founded Baghdad as his round city in 762.',
    ar: { a: { name: 'تأسيس بغداد', when: '762' }, b: { name: 'تأسيس القاهرة', when: '969' }, fact: 'أسس الخليفة المنصور بغداد "المدينة المدوّرة" عام 762.' } },
  { pack: 'arab', a: { name: 'University of al-Qarawiyyin', emoji: '📜', when: '859' }, b: { name: 'Oxford University', emoji: '🎓', when: 'teaching by 1096' }, first: 'a', fact: 'Fatima al-Fihri founded al-Qarawiyyin in Fez in 859.',
    ar: { a: { name: 'جامعة القرويين', when: '859' }, b: { name: 'جامعة أكسفورد', when: 'تُدرّس منذ 1096' }, fact: 'أسست فاطمة الفهرية جامعة القرويين في فاس عام 859.' } },
  { pack: 'arab', a: { name: 'Al-Azhar Mosque', emoji: '🕌', when: '970–972' }, b: { name: 'University of Bologna', emoji: '🎓', when: '1088' }, first: 'a', fact: 'Al-Azhar was built in Cairo in 970–972.',
    ar: { a: { name: 'الجامع الأزهر', when: '970–972' }, b: { name: 'جامعة بولونيا', when: '1088' }, fact: 'بُني الجامع الأزهر في القاهرة بين عامَي 970 و972.' } },
  { pack: 'arab', a: { name: 'iPhone', emoji: '📱', when: '2007' }, b: { name: 'Burj Khalifa (opened)', emoji: '🏙️', when: '2010' }, first: 'a', fact: 'Burj Khalifa opened in January 2010.',
    ar: { a: { name: 'آيفون', when: '2007' }, b: { name: 'افتتاح برج خليفة', when: '2010' }, fact: 'افتُتح برج خليفة في يناير 2010.' } },

  // tech & internet
  { pack: 'tech', a: { name: 'YouTube', emoji: '▶️', when: '2005' }, b: { name: 'iPhone', emoji: '📱', when: '2007' }, first: 'a', fact: 'The first YouTube video, "Me at the zoo", is from April 2005.' ,
    ar: { a: {name: "يوتيوب", when: "2005"}, b: {name: "آيفون", when: "2007"}, fact: "أول فيديو على يوتيوب \"Me at the zoo\" يعود إلى أبريل 2005." } },
  { pack: 'tech', a: { name: 'Google', emoji: '🔎', when: '1998' }, b: { name: 'Wikipedia', emoji: '📚', when: '2001' }, first: 'a', fact: 'Google was founded in a garage in 1998.' ,
    ar: { a: {name: "جوجل", when: "1998"}, b: {name: "ويكيبيديا", when: "2001"}, fact: "تأسست جوجل في مرآب عام 1998." } },
  { pack: 'tech', a: { name: 'Facebook', emoji: '👍', when: '2004' }, b: { name: 'YouTube', emoji: '▶️', when: '2005' }, first: 'a', fact: 'Facebook started as a site for Harvard students.' ,
    ar: { a: {name: "فيسبوك", when: "2004"}, b: {name: "يوتيوب", when: "2005"}, fact: "بدأ فيسبوك موقعًا لطلاب جامعة هارفارد." } },
  { pack: 'tech', a: { name: 'Instagram', emoji: '📸', when: '2010' }, b: { name: 'Snapchat', emoji: '👻', when: '2011' }, first: 'a', fact: 'Instagram launched on iPhone only.' ,
    ar: { a: {name: "إنستغرام", when: "2010"}, b: {name: "سناب شات", when: "2011"}, fact: "انطلق إنستغرام على الآيفون فقط." } },
  { pack: 'tech', a: { name: 'Email', emoji: '📧', when: '1971' }, b: { name: 'The World Wide Web', emoji: '🌐', when: '1989–1991' }, first: 'a', fact: 'The first network email was sent in 1971.' ,
    ar: { a: {name: "البريد الإلكتروني", when: "1971"}, b: {name: "الشبكة العنكبوتية العالمية", when: "1989–1991"}, fact: "أُرسل أول بريد إلكتروني عبر الشبكة عام 1971." } },
  { pack: 'tech', a: { name: 'Wi-Fi', emoji: '📶', when: '1997' }, b: { name: 'USB', emoji: '🔌', when: '1996' }, first: 'b', fact: 'USB 1.0 came out in 1996.' ,
    ar: { a: {name: "الواي فاي", when: "1997"}, b: {name: "منفذ USB", when: "1996"}, fact: "صدر USB 1.0 عام 1996." } },

  // games
  { pack: 'games', a: { name: 'Super Mario Bros.', emoji: '🍄', when: '1985' }, b: { name: 'Game Boy', emoji: '🎮', when: '1989' }, first: 'a', fact: 'Super Mario Bros. came out on the NES (Famicom) first.' ,
    ar: { a: {name: "سوبر ماريو بروس", when: "1985"}, b: {name: "جيم بوي", when: "1989"}, fact: "صدرت سوبر ماريو بروس أولًا على جهاز NES (فاميكوم)." } },
  { pack: 'games', a: { name: 'PlayStation', emoji: '🎮', when: '1994' }, b: { name: 'Nintendo 64', emoji: '🕹️', when: '1996' }, first: 'a', fact: 'The PlayStation came out in Japan in December 1994.' ,
    ar: { a: {name: "بلايستيشن", when: "1994"}, b: {name: "نينتندو 64", when: "1996"}, fact: "صدر البلايستيشن في اليابان في ديسمبر 1994." } },
  { pack: 'games', a: { name: 'Minecraft', emoji: '⛏️', when: '2009' }, b: { name: 'Angry Birds', emoji: '🐦', when: '2009' }, first: 'a', fact: 'Minecraft\'s first public version came out in May 2009; Angry Birds in December.' ,
    ar: { a: {name: "ماينكرافت", when: "2009"}, b: {name: "أنجري بيردز", when: "2009"}, fact: "صدرت أول نسخة عامة من ماينكرافت في مايو 2009، وأنجري بيردز في ديسمبر." } },
  { pack: 'games', a: { name: 'Pokémon games', emoji: '⚡', when: '1996' }, b: { name: 'Digimon', emoji: '🥚', when: '1997' }, first: 'a', fact: 'Digimon began as a virtual pet toy.' ,
    ar: { a: {name: "ألعاب بوكيمون", when: "1996"}, b: {name: "ديجيمون", when: "1997"}, fact: "بدأت ديجيمون كلعبة حيوان أليف إلكترونية." } },
  { pack: 'games', a: { name: 'Tetris', emoji: '🧱', when: '1984' }, b: { name: 'Super Mario Bros.', emoji: '🍄', when: '1985' }, first: 'a', fact: 'Tetris was made in the Soviet Union in 1984.' ,
    ar: { a: {name: "تتريس", when: "1984"}, b: {name: "سوبر ماريو بروس", when: "1985"}, fact: "صُنعت تتريس في الاتحاد السوفيتي عام 1984." } },

  // anime & animation
  { pack: 'anime', a: { name: 'One Piece (anime)', emoji: '🏴‍☠️', when: '1999' }, b: { name: 'Naruto (anime)', emoji: '🍥', when: '2002' }, first: 'a', fact: 'The One Piece anime has been running since 1999.' ,
    ar: { a: {name: "ون بيس (الأنمي)", when: "1999"}, b: {name: "ناروتو (الأنمي)", when: "2002"}, fact: "يُعرض أنمي ون بيس منذ 1999." } },
  { pack: 'anime', a: { name: 'Dragon Ball (manga)', emoji: '🐉', when: '1984' }, b: { name: 'Sailor Moon (manga)', emoji: '🌙', when: '1991' }, first: 'a', fact: 'Dragon Ball began in Weekly Shōnen Jump in 1984.' ,
    ar: { a: {name: "دراغون بول (المانغا)", when: "1984"}, b: {name: "سيلور مون (المانغا)", when: "1991"}, fact: "بدأت دراغون بول في مجلة شونين جمب الأسبوعية عام 1984." } },
  { pack: 'anime', a: { name: 'Bleach (manga)', emoji: '⚔️', when: '2001' }, b: { name: 'Death Note (manga)', emoji: '📓', when: '2003' }, first: 'a', fact: 'Both ran in Weekly Shōnen Jump.' ,
    ar: { a: {name: "بليتش (المانغا)", when: "2001"}, b: {name: "ديث نوت (المانغا)", when: "2003"}, fact: "نُشرت الاثنتان في مجلة شونين جمب الأسبوعية." } },
  { pack: 'anime', a: { name: 'Attack on Titan (anime)', emoji: '🧱', when: '2013' }, b: { name: 'Demon Slayer (anime)', emoji: '🗡️', when: '2019' }, first: 'a', fact: 'Attack on Titan\'s anime started in April 2013.' ,
    ar: { a: {name: "هجوم العمالقة (الأنمي)", when: "2013"}, b: {name: "قاتل الشياطين (الأنمي)", when: "2019"}, fact: "بدأ أنمي هجوم العمالقة في أبريل 2013." } },
  { pack: 'anime', a: { name: 'Studio Ghibli', emoji: '🌳', when: 'June 1985' }, b: { name: 'Pixar (as a company)', emoji: '💡', when: 'February 1986' }, first: 'a', fact: 'Ghibli was founded a few months before Pixar became its own company.' ,
    ar: { a: {name: "استوديو جيبلي", when: "يونيو 1985"}, b: {name: "بيكسار (كشركة)", when: "فبراير 1986"}, fact: "تأسس جيبلي قبل أشهر من استقلال بيكسار كشركة." } },
  { pack: 'anime', a: { name: 'Neon Genesis Evangelion', emoji: '🤖', when: '1995' }, b: { name: 'Cowboy Bebop', emoji: '🚀', when: '1998' }, first: 'a', fact: 'Evangelion first aired in October 1995.' ,
    ar: { a: {name: "إيفانجيليون", when: "1995"}, b: {name: "كاوبوي بيبوب", when: "1998"}, fact: "عُرض إيفانجيليون لأول مرة في أكتوبر 1995." } },

  // food & drink
  { pack: 'food', a: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, b: { name: 'Pepsi', emoji: '🥤', when: '1893' }, first: 'a', fact: 'Pepsi was first called "Brad\'s Drink".' ,
    ar: { a: {name: "كوكاكولا", when: "1886"}, b: {name: "بيبسي", when: "1893"}, fact: "كان اسم بيبسي في البداية \"مشروب براد\"." } },
  { pack: 'food', a: { name: 'Ice cream cone', emoji: '🍦', when: 'popular from 1904' }, b: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, first: 'b', fact: 'The ice cream cone became famous at the 1904 World\'s Fair.' ,
    ar: { a: {name: "كون الآيس كريم", when: "اشتهر منذ 1904"}, b: {name: "كوكاكولا", when: "1886"}, fact: "اشتهر كون الآيس كريم في معرض العالم عام 1904." } },
  { pack: 'food', a: { name: 'Sliced bread (sold)', emoji: '🍞', when: '1928' }, b: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, first: 'b', fact: 'Sliced bread was first sold in 1928.' ,
    ar: { a: {name: "الخبز المقطّع (للبيع)", when: "1928"}, b: {name: "كوكاكولا", when: "1886"}, fact: "بيع الخبز المقطّع لأول مرة عام 1928." } },
];
