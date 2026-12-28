-- Class levels, and a starter question bank with at least two topics for every class from JSS 1 to SS 3.
--
-- The questions were written for M3taLearn. They are NOT WAEC or BECE past questions, and a teacher of each subject
-- should review them. The correct answer is always options[0]; the server shuffles on delivery.

-- NULL means "every class", for topics that nobody has placed yet.
ALTER TABLE topics ADD COLUMN level text CHECK (level IN ('jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3'));
UPDATE topics SET level = split_part(id, '.', 2) WHERE split_part(id, '.', 2) IN ('jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3');

-- The first four topics were filed under university-style subjects. In school they are all Mathematics.
UPDATE topics SET subject = 'Mathematics', level = 'ss3' WHERE id IN ('chain-rule', 'integration');
UPDATE topics SET subject = 'Mathematics', level = 'ss2' WHERE id = 'matrices';
-- Differential equations are not taught in secondary school. Old answers still point at the questions, so they are only taken out of use.
UPDATE topics SET subject = 'Mathematics', level = 'ss3' WHERE id = 'differential-equations';
UPDATE questions SET active = false WHERE topic_id = 'differential-equations';

INSERT INTO student_subjects (user_id, subject, score)
  SELECT user_id, 'Mathematics', round(avg(score))::int FROM student_subjects WHERE subject IN ('Calculus', 'Algebra') GROUP BY user_id
  ON CONFLICT (user_id, subject) DO NOTHING;
DELETE FROM student_subjects WHERE subject IN ('Calculus', 'Algebra');

INSERT INTO topics (id, name, subject, level) VALUES
  ('mathematics.jss1.fractions', 'Fractions', 'Mathematics', 'jss1'),
  ('english.jss1.parts-of-speech', 'Parts of speech', 'English Language', 'jss1'),
  ('mathematics.jss2.pythagoras-theorem', 'Pythagoras theorem', 'Mathematics', 'jss2'),
  ('biology.jss2.the-circulatory-system', 'The circulatory system', 'Biology', 'jss2'),
  ('mathematics.jss3.probability', 'Probability', 'Mathematics', 'jss3'),
  ('english.jss3.concord', 'Concord', 'English Language', 'jss3'),
  ('mathematics.ss1.indices', 'Indices', 'Mathematics', 'ss1'),
  ('chemistry.ss1.atomic-structure', 'Atomic structure', 'Chemistry', 'ss1'),
  ('mathematics.ss2.arithmetic-and-geometric-progressions', 'Arithmetic and geometric progressions', 'Mathematics', 'ss2'),
  ('chemistry.ss2.gas-laws', 'Gas laws', 'Chemistry', 'ss2'),
  ('english.ss3.figures-of-speech', 'Figures of speech', 'English Language', 'ss3'),
  ('physics.ss3.current-electricity-and-ohms-law', 'Current electricity and Ohm''s law', 'Physics', 'ss3')
ON CONFLICT (id) DO NOTHING;

INSERT INTO questions (id, topic_id, difficulty, prompt, options, explanation) VALUES
  ('j1f-1a', 'mathematics.jss1.fractions', 1, 'Which fraction is equal to $\frac{1}{2}$?', '["$\\frac{4}{8}$","$\\frac{2}{3}$","$\\frac{3}{5}$","$\\frac{1}{4}$"]'::jsonb, 'Divide the top and bottom of $\frac{4}{8}$ by $4$ and you get $\frac{1}{2}$.'),
  ('j1f-1b', 'mathematics.jss1.fractions', 1, 'Work out $\frac{2}{7} + \frac{3}{7}$.', '["$\\frac{5}{7}$","$\\frac{5}{14}$","$\\frac{6}{7}$","$\\frac{1}{7}$"]'::jsonb, 'The bottoms are the same, so add only the tops: $2 + 3 = 5$. The answer is $\frac{5}{7}$.'),
  ('j1f-2a', 'mathematics.jss1.fractions', 2, 'Work out $\frac{1}{2} + \frac{1}{3}$.', '["$\\frac{5}{6}$","$\\frac{2}{5}$","$\\frac{1}{6}$","$\\frac{2}{6}$"]'::jsonb, 'Change both to sixths: $\frac{3}{6} + \frac{2}{6} = \frac{5}{6}$.'),
  ('j1f-2b', 'mathematics.jss1.fractions', 2, 'Work out $\frac{3}{4} \times \frac{2}{5}$ in its lowest terms.', '["$\\frac{3}{10}$","$\\frac{5}{9}$","$\\frac{15}{8}$","$\\frac{5}{20}$"]'::jsonb, 'Multiply the tops and the bottoms: $\frac{6}{20}$. Divide both by $2$ to get $\frac{3}{10}$.'),
  ('j1f-3a', 'mathematics.jss1.fractions', 3, 'Work out $1\frac{1}{2} \div \frac{3}{4}$.', '["$2$","$\\frac{9}{8}$","$\\frac{1}{2}$","$\\frac{3}{4}$"]'::jsonb, '$1\frac{1}{2} = \frac{3}{2}$. To divide, turn the second fraction over and multiply: $\frac{3}{2} \times \frac{4}{3} = \frac{12}{6} = 2$.'),
  ('j1f-3b', 'mathematics.jss1.fractions', 3, 'Ada spends $\frac{1}{3}$ of her money on books and $\frac{1}{4}$ on transport. What fraction is left?', '["$\\frac{5}{12}$","$\\frac{7}{12}$","$\\frac{5}{7}$","$\\frac{1}{2}$"]'::jsonb, 'She spends $\frac{4}{12} + \frac{3}{12} = \frac{7}{12}$. What is left is $1 - \frac{7}{12} = \frac{5}{12}$.'),
  ('j1p-1a', 'english.jss1.parts-of-speech', 1, 'Which word is a noun?', '["teacher","quickly","beautiful","sing"]'::jsonb, 'A noun names a person, place, thing or idea. "Teacher" names a person.'),
  ('j1p-1b', 'english.jss1.parts-of-speech', 1, 'Pick the verb: "The boys play football."', '["play","boys","football","The"]'::jsonb, 'A verb tells you what is being done. The boys are doing the action "play".'),
  ('j1p-2a', 'english.jss1.parts-of-speech', 2, 'Pick the adjective: "She wore a clean uniform."', '["clean","wore","uniform","She"]'::jsonb, 'An adjective describes a noun. "Clean" tells you what kind of uniform.'),
  ('j1p-2b', 'english.jss1.parts-of-speech', 2, 'Pick the adverb: "He answered the question politely."', '["politely","answered","question","He"]'::jsonb, 'An adverb often tells you how something is done. He answered how? Politely.'),
  ('j1p-3a', 'english.jss1.parts-of-speech', 3, 'Pick the preposition: "The book is under the table."', '["under","book","is","table"]'::jsonb, 'A preposition shows how one thing relates to another. "Under" shows where the book is compared with the table.'),
  ('j1p-3b', 'english.jss1.parts-of-speech', 3, 'What part of speech is "fast" in "Bola runs fast"?', '["Adverb","Adjective","Noun","Pronoun"]'::jsonb, '"Fast" tells you how Bola runs, so it describes a verb. That makes it an adverb here. In "a fast car" it would be an adjective.'),
  ('j2y-1a', 'mathematics.jss2.pythagoras-theorem', 1, 'In a right-angled triangle, which side is the hypotenuse?', '["The side opposite the right angle","The shortest side","The side at the bottom","Either side next to the right angle"]'::jsonb, 'The hypotenuse is always opposite the right angle, and it is the longest side.'),
  ('j2y-1b', 'mathematics.jss2.pythagoras-theorem', 1, 'The two shorter sides of a right-angled triangle are 3 cm and 4 cm. How long is the hypotenuse?', '["5 cm","7 cm","12 cm","25 cm"]'::jsonb, '$3^2 + 4^2 = 9 + 16 = 25$, and $\sqrt{25} = 5$.'),
  ('j2y-2a', 'mathematics.jss2.pythagoras-theorem', 2, 'The hypotenuse is 13 cm and one side is 5 cm. How long is the other side?', '["12 cm","8 cm","18 cm","144 cm"]'::jsonb, 'Take away this time: $13^2 - 5^2 = 169 - 25 = 144$, and $\sqrt{144} = 12$.'),
  ('j2y-2b', 'mathematics.jss2.pythagoras-theorem', 2, 'Which three lengths make a right-angled triangle?', '["6, 8, 10","4, 5, 6","5, 6, 7","2, 3, 4"]'::jsonb, 'Check the two shorter sides against the longest: $6^2 + 8^2 = 36 + 64 = 100 = 10^2$. The others do not match.'),
  ('j2y-3a', 'mathematics.jss2.pythagoras-theorem', 3, 'A 10 m ladder leans on a wall. Its foot is 6 m from the wall on level ground. How high up the wall does it reach?', '["8 m","4 m","16 m","64 m"]'::jsonb, 'The ladder is the hypotenuse. $10^2 - 6^2 = 100 - 36 = 64$, and $\sqrt{64} = 8$.'),
  ('j2y-3b', 'mathematics.jss2.pythagoras-theorem', 3, 'A rectangle is 9 cm by 12 cm. How long is its diagonal?', '["15 cm","21 cm","10.5 cm","225 cm"]'::jsonb, 'The diagonal is the hypotenuse: $9^2 + 12^2 = 81 + 144 = 225$, and $\sqrt{225} = 15$.'),
  ('j2c-1a', 'biology.jss2.the-circulatory-system', 1, 'Which organ pumps blood round the body?', '["Heart","Lungs","Liver","Kidney"]'::jsonb, 'The heart is a muscle that pushes blood through the blood vessels.'),
  ('j2c-1b', 'biology.jss2.the-circulatory-system', 1, 'Which blood cells help the body to fight germs?', '["White blood cells","Red blood cells","Platelets","Plasma"]'::jsonb, 'White blood cells defend the body against germs. Red blood cells carry oxygen.'),
  ('j2c-2a', 'biology.jss2.the-circulatory-system', 2, 'Which blood vessels carry blood away from the heart?', '["Arteries","Veins","Capillaries","Valves"]'::jsonb, 'Arteries take blood away from the heart. Veins bring it back.'),
  ('j2c-2b', 'biology.jss2.the-circulatory-system', 2, 'What substance in red blood cells carries oxygen?', '["Haemoglobin","Plasma","Glucose","Insulin"]'::jsonb, 'Haemoglobin joins with oxygen in the lungs and lets it go where the body needs it. It also gives blood its red colour.'),
  ('j2c-3a', 'biology.jss2.the-circulatory-system', 3, 'How many chambers does the human heart have?', '["Four","Two","Three","Five"]'::jsonb, 'There are two atria at the top and two ventricles below, which makes four.'),
  ('j2c-3b', 'biology.jss2.the-circulatory-system', 3, 'Why is the wall of the left ventricle thicker than the wall of the right ventricle?', '["It pumps blood to the whole body","It pumps blood only to the lungs","It stores more blood","It makes red blood cells"]'::jsonb, 'The left ventricle pushes blood all round the body, so it needs stronger muscle. The right ventricle only sends blood to the lungs nearby.'),
  ('j3p-1a', 'mathematics.jss3.probability', 1, 'A fair coin is tossed once. What is the probability of a head?', '["$\\frac{1}{2}$","$\\frac{1}{4}$","$1$","$0$"]'::jsonb, 'There are two equally likely results and one of them is a head, so the probability is $\frac{1}{2}$.'),
  ('j3p-1b', 'mathematics.jss3.probability', 1, 'What is the probability of something that is certain to happen?', '["$1$","$0$","$\\frac{1}{2}$","$100$"]'::jsonb, 'Probability goes from $0$ (impossible) to $1$ (certain).'),
  ('j3p-2a', 'mathematics.jss3.probability', 2, 'A fair die is thrown once. What is the probability of an even number?', '["$\\frac{1}{2}$","$\\frac{1}{3}$","$\\frac{1}{6}$","$\\frac{2}{3}$"]'::jsonb, 'The even numbers are 2, 4 and 6. That is $\frac{3}{6} = \frac{1}{2}$.'),
  ('j3p-2b', 'mathematics.jss3.probability', 2, 'A bag holds 5 red balls and 3 blue balls. One ball is picked without looking. What is the probability that it is blue?', '["$\\frac{3}{8}$","$\\frac{3}{5}$","$\\frac{5}{8}$","$\\frac{1}{3}$"]'::jsonb, 'There are $5 + 3 = 8$ balls altogether and 3 are blue, so the probability is $\frac{3}{8}$.'),
  ('j3p-3a', 'mathematics.jss3.probability', 3, 'The probability that it rains tomorrow is 0.35. What is the probability that it does not rain?', '["0.65","0.35","0.75","1.35"]'::jsonb, 'It either rains or it does not, so the two probabilities add up to 1. $1 - 0.35 = 0.65$.'),
  ('j3p-3b', 'mathematics.jss3.probability', 3, 'A fair die is thrown once. What is the probability of a prime number?', '["$\\frac{1}{2}$","$\\frac{2}{3}$","$\\frac{1}{3}$","$\\frac{5}{6}$"]'::jsonb, 'The primes on a die are 2, 3 and 5 (1 is not prime). That is $\frac{3}{6} = \frac{1}{2}$.'),
  ('j3e-1a', 'english.jss3.concord', 1, 'Complete the sentence: "The girl ___ to school every day."', '["goes","go","going","are going"]'::jsonb, '"The girl" is one person, so the verb takes an "s" form: goes.'),
  ('j3e-1b', 'english.jss3.concord', 1, 'Complete the sentence: "My brothers ___ in Enugu."', '["live","lives","is living","living"]'::jsonb, '"My brothers" is more than one person, so use the plain form: live.'),
  ('j3e-2a', 'english.jss3.concord', 2, 'Complete the sentence: "Each of the students ___ a textbook."', '["has","have","are having","were having"]'::jsonb, '"Each" is singular, whatever comes after "of". So: each ... has.'),
  ('j3e-2b', 'english.jss3.concord', 2, 'Complete the sentence: "The bag of oranges ___ on the table."', '["is","are","were","have been"]'::jsonb, 'The subject is "bag", not "oranges". One bag is.'),
  ('j3e-3a', 'english.jss3.concord', 3, 'Complete the sentence: "Neither the teacher nor the pupils ___ present."', '["were","was","is","has been"]'::jsonb, 'With "neither ... nor", the verb follows the nearer subject. "Pupils" is plural, so: were.'),
  ('j3e-3b', 'english.jss3.concord', 3, 'Complete the sentence: "The principal, together with his teachers, ___ arrived."', '["has","have","are","were"]'::jsonb, '"Together with his teachers" is extra information. The subject is still "the principal", which is singular: has.'),
  ('s1i-1a', 'mathematics.ss1.indices', 1, 'Simplify $2^3 \times 2^4$.', '["$2^7$","$2^{12}$","$4^7$","$2^1$"]'::jsonb, 'When you multiply powers of the same base, add the powers: $3 + 4 = 7$.'),
  ('s1i-1b', 'mathematics.ss1.indices', 1, 'What is the value of $5^0$?', '["$1$","$0$","$5$","$\\frac{1}{5}$"]'::jsonb, 'Any number except zero, raised to the power $0$, is $1$.'),
  ('s1i-2a', 'mathematics.ss1.indices', 2, 'Evaluate $8^{2/3}$.', '["$4$","$2$","$16$","$\\frac{16}{3}$"]'::jsonb, 'The $3$ on the bottom means cube root: the cube root of $8$ is $2$. Then square it: $2^2 = 4$.'),
  ('s1i-2b', 'mathematics.ss1.indices', 2, 'Simplify $(3x^2)^3$.', '["$27x^6$","$9x^6$","$27x^5$","$3x^6$"]'::jsonb, 'The power applies to everything inside: $3^3 = 27$ and $(x^2)^3 = x^6$.'),
  ('s1i-3a', 'mathematics.ss1.indices', 3, 'Solve $2^{x+1} = 32$.', '["$x = 4$","$x = 5$","$x = 16$","$x = 6$"]'::jsonb, 'Write $32$ as $2^5$. The bases match, so $x + 1 = 5$ and $x = 4$.'),
  ('s1i-3b', 'mathematics.ss1.indices', 3, 'Evaluate $27^{-1/3}$.', '["$\\frac{1}{3}$","$-3$","$-9$","$3$"]'::jsonb, 'The minus sign means one over: $\frac{1}{27^{1/3}}$. The cube root of $27$ is $3$, so the answer is $\frac{1}{3}$.'),
  ('s1a-1a', 'chemistry.ss1.atomic-structure', 1, 'Which particle has a negative charge?', '["Electron","Proton","Neutron","Nucleus"]'::jsonb, 'Electrons are negative, protons are positive and neutrons have no charge.'),
  ('s1a-1b', 'chemistry.ss1.atomic-structure', 1, 'What does the atomic number of an element tell you?', '["The number of protons","The number of neutrons","The number of protons and neutrons","The number of shells"]'::jsonb, 'The atomic number is the number of protons. It is what makes one element different from another.'),
  ('s1a-2a', 'chemistry.ss1.atomic-structure', 2, 'An atom has atomic number 11 and mass number 23. How many neutrons does it have?', '["12","11","23","34"]'::jsonb, 'Mass number is protons plus neutrons, so the neutrons are $23 - 11 = 12$.'),
  ('s1a-2b', 'chemistry.ss1.atomic-structure', 2, 'What is the electron arrangement of chlorine (atomic number 17)?', '["2, 8, 7","2, 7, 8","8, 8, 1","2, 8, 8"]'::jsonb, 'Fill the shells in order: 2, then 8, which leaves $17 - 10 = 7$ in the outer shell.'),
  ('s1a-3a', 'chemistry.ss1.atomic-structure', 3, 'Isotopes of an element have the same number of protons but different numbers of what?', '["Neutrons","Electrons","Shells","Outer electrons"]'::jsonb, 'Isotopes are atoms of one element whose neutron numbers, and so mass numbers, are different.'),
  ('s1a-3b', 'chemistry.ss1.atomic-structure', 3, 'Chlorine is 75% $\text{Cl-35}$ and 25% $\text{Cl-37}$. What is its relative atomic mass?', '["35.5","36.0","36.5","35.0"]'::jsonb, 'Weight each mass by how common it is: $0.75 \times 35 + 0.25 \times 37 = 26.25 + 9.25 = 35.5$.'),
  ('s2p-1a', 'mathematics.ss2.arithmetic-and-geometric-progressions', 1, 'What is the common difference of 3, 7, 11, 15, ...?', '["4","3","7","12"]'::jsonb, 'Subtract any term from the next one: $7 - 3 = 4$.'),
  ('s2p-1b', 'mathematics.ss2.arithmetic-and-geometric-progressions', 1, 'What is the common ratio of 2, 6, 18, 54, ...?', '["3","4","2","12"]'::jsonb, 'Divide any term by the one before it: $6 \div 2 = 3$.'),
  ('s2p-2a', 'mathematics.ss2.arithmetic-and-geometric-progressions', 2, 'Find the 10th term of the arithmetic progression 5, 8, 11, ...', '["32","35","30","50"]'::jsonb, 'Use $a + (n - 1)d$ with $a = 5$, $d = 3$, $n = 10$: $5 + 9 \times 3 = 32$.'),
  ('s2p-2b', 'mathematics.ss2.arithmetic-and-geometric-progressions', 2, 'Find the 5th term of the geometric progression 3, 6, 12, ...', '["48","96","24","15"]'::jsonb, 'Use $ar^{n-1}$ with $a = 3$, $r = 2$, $n = 5$: $3 \times 2^4 = 3 \times 16 = 48$.'),
  ('s2p-3a', 'mathematics.ss2.arithmetic-and-geometric-progressions', 3, 'Find the sum of the first 20 terms of 1, 2, 3, 4, ...', '["210","200","190","420"]'::jsonb, 'Use $\frac{n}{2}(a + l)$: $\frac{20}{2}(1 + 20) = 10 \times 21 = 210$.'),
  ('s2p-3b', 'mathematics.ss2.arithmetic-and-geometric-progressions', 3, 'Find the sum to infinity of $8 + 4 + 2 + 1 + \ldots$', '["16","15","14","32"]'::jsonb, 'Here $a = 8$ and $r = \frac{1}{2}$. The sum to infinity is $\frac{a}{1 - r} = 8 \div \frac{1}{2} = 16$.'),
  ('s2g-1a', 'chemistry.ss2.gas-laws', 1, 'Boyle''s law links which two quantities, at constant temperature?', '["Pressure and volume","Volume and temperature","Pressure and mass","Temperature and mass"]'::jsonb, 'Boyle''s law says that the volume of a fixed mass of gas is inversely proportional to its pressure when the temperature stays the same.'),
  ('s2g-1b', 'chemistry.ss2.gas-laws', 1, 'What is 27 °C in kelvin?', '["300 K","246 K","327 K","273 K"]'::jsonb, 'Add 273 to change degrees Celsius to kelvin: $27 + 273 = 300$.'),
  ('s2g-2a', 'chemistry.ss2.gas-laws', 2, 'A gas fills $200\text{ cm}^3$ at 1 atm. What volume does it fill at 4 atm and the same temperature?', '["$50\\text{ cm}^3$","$800\\text{ cm}^3$","$100\\text{ cm}^3$","$204\\text{ cm}^3$"]'::jsonb, '$P_1V_1 = P_2V_2$, so $1 \times 200 = 4 \times V_2$ and $V_2 = 50$. More pressure means less volume.'),
  ('s2g-2b', 'chemistry.ss2.gas-laws', 2, 'A gas fills $150\text{ cm}^3$ at 300 K. What volume does it fill at 400 K and the same pressure?', '["$200\\text{ cm}^3$","$112.5\\text{ cm}^3$","$250\\text{ cm}^3$","$175\\text{ cm}^3$"]'::jsonb, 'Volume rises in step with kelvin temperature: $150 \times \frac{400}{300} = 200$.'),
  ('s2g-3a', 'chemistry.ss2.gas-laws', 3, 'A gas fills $300\text{ cm}^3$ at 27 °C. At constant pressure, what volume does it fill at 127 °C?', '["$400\\text{ cm}^3$","$1411\\text{ cm}^3$","$225\\text{ cm}^3$","$350\\text{ cm}^3$"]'::jsonb, 'Change to kelvin first: 27 °C is 300 K and 127 °C is 400 K. Then $300 \times \frac{400}{300} = 400$.'),
  ('s2g-3b', 'chemistry.ss2.gas-laws', 3, 'Two gases that do not react are mixed. Their partial pressures are 0.3 atm and 0.5 atm. What is the total pressure?', '["0.8 atm","0.2 atm","0.15 atm","0.4 atm"]'::jsonb, 'Dalton''s law says that the total pressure is the sum of the partial pressures: $0.3 + 0.5 = 0.8$.'),
  ('s3f-1a', 'english.ss3.figures-of-speech', 1, '"Her smile is like the morning sun." Which figure of speech is this?', '["Simile","Metaphor","Hyperbole","Irony"]'::jsonb, 'A simile compares two things using "like" or "as".'),
  ('s3f-1b', 'english.ss3.figures-of-speech', 1, '"The classroom was a zoo." Which figure of speech is this?', '["Metaphor","Simile","Personification","Euphemism"]'::jsonb, 'A metaphor says one thing is another, without "like" or "as".'),
  ('s3f-2a', 'english.ss3.figures-of-speech', 2, '"The wind whispered through the trees." Which figure of speech is this?', '["Personification","Simile","Oxymoron","Irony"]'::jsonb, 'Whispering is something people do. Giving it to the wind is personification.'),
  ('s3f-2b', 'english.ss3.figures-of-speech', 2, '"I have told you a million times." Which figure of speech is this?', '["Hyperbole","Euphemism","Paradox","Metaphor"]'::jsonb, 'Hyperbole is deliberate exaggeration, used to make a point.'),
  ('s3f-3a', 'english.ss3.figures-of-speech', 3, '"He passed away last night" is used in place of "he died". Which figure of speech is this?', '["Euphemism","Hyperbole","Oxymoron","Personification"]'::jsonb, 'A euphemism is a gentler way of saying something painful or unpleasant.'),
  ('s3f-3b', 'english.ss3.figures-of-speech', 3, 'Which of these is an oxymoron?', '["Bitter sweet","As brave as a lion","The stars danced","Time is money"]'::jsonb, 'An oxymoron puts two opposite words side by side, as in "bitter sweet".'),
  ('s3o-1a', 'physics.ss3.current-electricity-and-ohms-law', 1, 'What is the unit of electrical resistance?', '["Ohm","Ampere","Volt","Watt"]'::jsonb, 'Resistance is measured in ohms, current in amperes, voltage in volts and power in watts.'),
  ('s3o-1b', 'physics.ss3.current-electricity-and-ohms-law', 1, 'A 12 V battery drives a current of 3 A through a resistor. What is the resistance?', '["4 ohms","36 ohms","9 ohms","0.25 ohms"]'::jsonb, '$R = \frac{V}{I} = \frac{12}{3} = 4$ ohms.'),
  ('s3o-2a', 'physics.ss3.current-electricity-and-ohms-law', 2, 'Resistors of 2, 3 and 5 ohms are joined in series. What is the total resistance?', '["10 ohms","30 ohms","1 ohm","5 ohms"]'::jsonb, 'In series, resistances simply add: $2 + 3 + 5 = 10$.'),
  ('s3o-2b', 'physics.ss3.current-electricity-and-ohms-law', 2, 'Two 6-ohm resistors are joined in parallel. What is the total resistance?', '["3 ohms","12 ohms","6 ohms","36 ohms"]'::jsonb, '$\frac{1}{R} = \frac{1}{6} + \frac{1}{6} = \frac{2}{6}$, so $R = 3$. In parallel the total is always less than the smallest resistor.'),
  ('s3o-3a', 'physics.ss3.current-electricity-and-ohms-law', 3, 'A cell of e.m.f. 2 V and internal resistance 0.5 ohm is connected to a 3.5-ohm resistor. What current flows?', '["0.5 A","0.57 A","4 A","2 A"]'::jsonb, '$I = \frac{E}{R + r} = \frac{2}{3.5 + 0.5} = \frac{2}{4} = 0.5$ A.'),
  ('s3o-3b', 'physics.ss3.current-electricity-and-ohms-law', 3, 'How much electrical energy does a 60 W lamp use in 5 minutes?', '["18,000 J","300 J","12 J","3,600 J"]'::jsonb, 'Energy is power times time in seconds: $60 \times (5 \times 60) = 60 \times 300 = 18000$ J.');
