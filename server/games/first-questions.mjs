/**
 * "Which Came First?" questions. `first` is the one that came first ('a' or 'b');
 * `when` is shown at the reveal. Dates are the commonly cited ones (approximate
 * for prehistory); prefer well-documented facts over trick questions.
 */
export const PACKS = { nature: 'Nature', history: 'History', tech: 'Tech & internet', games: 'Games', anime: 'Anime & animation', food: 'Food & drink' };

export const QUESTIONS = [
  // nature
  { pack: 'nature', a: { name: 'Sharks', emoji: '🦈', when: '~450 million years ago' }, b: { name: 'Dinosaurs', emoji: '🦖', when: '~230 million years ago' }, first: 'a', fact: 'Sharks have outlived five mass extinctions.' },
  { pack: 'nature', a: { name: 'Trees', emoji: '🌳', when: '~385 million years ago' }, b: { name: 'Sharks', emoji: '🦈', when: '~450 million years ago' }, first: 'b', fact: 'Sharks are older than trees.' },
  { pack: 'nature', a: { name: 'Dinosaurs', emoji: '🦖', when: '~230 million years ago' }, b: { name: 'Flowers', emoji: '🌸', when: '~130 million years ago' }, first: 'a', fact: 'Most dinosaurs never saw a flower.' },
  { pack: 'nature', a: { name: 'Jellyfish', emoji: '🪼', when: '~500+ million years ago' }, b: { name: 'Dinosaurs', emoji: '🦕', when: '~230 million years ago' }, first: 'a', fact: 'Jellyfish are among the oldest animals with many cells.' },

  // history
  { pack: 'history', a: { name: 'Great Pyramid of Giza', emoji: '🔺', when: '~2560 BC' }, b: { name: 'Last woolly mammoths', emoji: '🦣', when: 'died out ~2000 BC' }, first: 'a', fact: 'Mammoths were still alive when the Great Pyramid was built.' },
  { pack: 'history', a: { name: 'Cleopatra', emoji: '👑', when: '69–30 BC' }, b: { name: 'Great Pyramid of Giza', emoji: '🔺', when: '~2560 BC' }, first: 'b', fact: 'Cleopatra lived closer in time to the Moon landing than to the building of the Great Pyramid.' },
  { pack: 'history', a: { name: 'Oxford University', emoji: '🎓', when: 'teaching by 1096' }, b: { name: 'Aztec city Tenochtitlan', emoji: '🏛️', when: 'founded 1325' }, first: 'a', fact: 'Oxford was teaching students two centuries before Tenochtitlan was founded.' },
  { pack: 'history', a: { name: 'Viking raid on Lindisfarne', emoji: '⚔️', when: '793' }, b: { name: 'Oxford University', emoji: '🎓', when: 'teaching by 1096' }, first: 'a', fact: 'The Viking Age is usually dated from the Lindisfarne raid.' },
  { pack: 'history', a: { name: 'Fax machine', emoji: '📠', when: 'patented 1843' }, b: { name: 'Telephone', emoji: '☎️', when: 'patented 1876' }, first: 'a', fact: 'Alexander Bain patented a fax-like machine 33 years before the telephone.' },
  { pack: 'history', a: { name: 'Lighter', emoji: '🔥', when: '1823' }, b: { name: 'Friction match', emoji: '🔥', when: '1826' }, first: 'a', fact: 'Döbereiner\'s lamp, an early lighter, came three years before the friction match.' },
  { pack: 'history', a: { name: 'Steam locomotive', emoji: '🚂', when: '1804' }, b: { name: 'Bicycle', emoji: '🚲', when: '1817' }, first: 'a', fact: 'The first bicycle (the "running machine") had no pedals.' },
  { pack: 'history', a: { name: 'Nintendo', emoji: '🎴', when: 'founded 1889' }, b: { name: 'Ford Motor Company', emoji: '🚗', when: 'founded 1903' }, first: 'a', fact: 'Nintendo started out making playing cards.' },

  // tech & internet
  { pack: 'tech', a: { name: 'YouTube', emoji: '▶️', when: '2005' }, b: { name: 'iPhone', emoji: '📱', when: '2007' }, first: 'a', fact: 'The first YouTube video, "Me at the zoo", is from April 2005.' },
  { pack: 'tech', a: { name: 'Google', emoji: '🔎', when: '1998' }, b: { name: 'Wikipedia', emoji: '📚', when: '2001' }, first: 'a', fact: 'Google was founded in a garage in 1998.' },
  { pack: 'tech', a: { name: 'Facebook', emoji: '👍', when: '2004' }, b: { name: 'YouTube', emoji: '▶️', when: '2005' }, first: 'a', fact: 'Facebook started as a site for Harvard students.' },
  { pack: 'tech', a: { name: 'Instagram', emoji: '📸', when: '2010' }, b: { name: 'Snapchat', emoji: '👻', when: '2011' }, first: 'a', fact: 'Instagram launched on iPhone only.' },
  { pack: 'tech', a: { name: 'Email', emoji: '📧', when: '1971' }, b: { name: 'The World Wide Web', emoji: '🌐', when: '1989–1991' }, first: 'a', fact: 'The first network email was sent in 1971.' },
  { pack: 'tech', a: { name: 'Wi-Fi', emoji: '📶', when: '1997' }, b: { name: 'USB', emoji: '🔌', when: '1996' }, first: 'b', fact: 'USB 1.0 came out in 1996.' },

  // games
  { pack: 'games', a: { name: 'Super Mario Bros.', emoji: '🍄', when: '1985' }, b: { name: 'Game Boy', emoji: '🎮', when: '1989' }, first: 'a', fact: 'Super Mario Bros. came out on the NES (Famicom) first.' },
  { pack: 'games', a: { name: 'PlayStation', emoji: '🎮', when: '1994' }, b: { name: 'Nintendo 64', emoji: '🕹️', when: '1996' }, first: 'a', fact: 'The PlayStation came out in Japan in December 1994.' },
  { pack: 'games', a: { name: 'Minecraft', emoji: '⛏️', when: '2009' }, b: { name: 'Angry Birds', emoji: '🐦', when: '2009' }, first: 'a', fact: 'Minecraft\'s first public version came out in May 2009; Angry Birds in December.' },
  { pack: 'games', a: { name: 'Pokémon games', emoji: '⚡', when: '1996' }, b: { name: 'Digimon', emoji: '🥚', when: '1997' }, first: 'a', fact: 'Digimon began as a virtual pet toy.' },
  { pack: 'games', a: { name: 'Tetris', emoji: '🧱', when: '1984' }, b: { name: 'Super Mario Bros.', emoji: '🍄', when: '1985' }, first: 'a', fact: 'Tetris was made in the Soviet Union in 1984.' },

  // anime & animation
  { pack: 'anime', a: { name: 'One Piece (anime)', emoji: '🏴‍☠️', when: '1999' }, b: { name: 'Naruto (anime)', emoji: '🍥', when: '2002' }, first: 'a', fact: 'The One Piece anime has been running since 1999.' },
  { pack: 'anime', a: { name: 'Dragon Ball (manga)', emoji: '🐉', when: '1984' }, b: { name: 'Sailor Moon (manga)', emoji: '🌙', when: '1991' }, first: 'a', fact: 'Dragon Ball began in Weekly Shōnen Jump in 1984.' },
  { pack: 'anime', a: { name: 'Bleach (manga)', emoji: '⚔️', when: '2001' }, b: { name: 'Death Note (manga)', emoji: '📓', when: '2003' }, first: 'a', fact: 'Both ran in Weekly Shōnen Jump.' },
  { pack: 'anime', a: { name: 'Attack on Titan (anime)', emoji: '🧱', when: '2013' }, b: { name: 'Demon Slayer (anime)', emoji: '🗡️', when: '2019' }, first: 'a', fact: 'Attack on Titan\'s anime started in April 2013.' },
  { pack: 'anime', a: { name: 'Studio Ghibli', emoji: '🌳', when: 'June 1985' }, b: { name: 'Pixar (as a company)', emoji: '💡', when: 'February 1986' }, first: 'a', fact: 'Ghibli was founded a few months before Pixar became its own company.' },
  { pack: 'anime', a: { name: 'Neon Genesis Evangelion', emoji: '🤖', when: '1995' }, b: { name: 'Cowboy Bebop', emoji: '🚀', when: '1998' }, first: 'a', fact: 'Evangelion first aired in October 1995.' },

  // food & drink
  { pack: 'food', a: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, b: { name: 'Pepsi', emoji: '🥤', when: '1893' }, first: 'a', fact: 'Pepsi was first called "Brad\'s Drink".' },
  { pack: 'food', a: { name: 'Ice cream cone', emoji: '🍦', when: 'popular from 1904' }, b: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, first: 'b', fact: 'The ice cream cone became famous at the 1904 World\'s Fair.' },
  { pack: 'food', a: { name: 'Sliced bread (sold)', emoji: '🍞', when: '1928' }, b: { name: 'Coca-Cola', emoji: '🥤', when: '1886' }, first: 'b', fact: 'Sliced bread was first sold in 1928.' },
];
