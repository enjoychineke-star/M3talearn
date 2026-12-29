// Lesson content for the built-in (offline) tutor. Generated from the demo tutor's lesson text, with fixed example
// numbers. It is the tutor that answers when no AI provider is configured, and the content the tests rely on.
import type { Lesson, LessonKind, WrittenTopic } from './types.js';

export const TOPIC_NAMES: Readonly<Record<WrittenTopic, string>> = {
  "chain-rule": "Chain Rule",
  "integration": "Integration",
  "differential-equations": "Differential Equations",
  "matrices": "Matrices"
};

export const LESSONS: Readonly<Record<WrittenTopic, Readonly<Record<LessonKind, Lesson>>>> = {
  "chain-rule": {
    "standard": {
      "kind": "standard",
      "label": "Standard explanation",
      "blocks": [
        {
          "type": "text",
          "text": "The **Chain Rule** is how you differentiate a function that sits inside another function, like $\\sin(x^{2})$ or $(3x + 1)^{5}$."
        },
        {
          "type": "text",
          "text": "If $y = f(g(x))$, then"
        },
        {
          "type": "math",
          "tex": "\\frac{dy}{dx} = f'(g(x)) \\cdot g'(x)",
          "alt": "dy by dx equals f prime of g of x, times g prime of x"
        },
        {
          "type": "text",
          "text": "In words: take the derivative of the **outer** function (leave the inside alone), then multiply by the derivative of the **inner** function."
        },
        {
          "type": "text",
          "text": "Would you like a simple example or a step-by-step breakdown?"
        }
      ],
      "followUps": [
        {
          "label": "Show a simple example",
          "prompt": "Show me a simple example"
        },
        {
          "label": "Step-by-step breakdown",
          "prompt": "Give me a step-by-step breakdown"
        }
      ]
    },
    "angle": {
      "kind": "angle",
      "label": "A different angle: speed",
      "blocks": [
        {
          "type": "text",
          "text": "No problem, that's on the explanation, not you. Let's drop the symbols for a moment and think about **speed**."
        },
        {
          "type": "text",
          "text": "A bike travels 4 times as fast as you walk. A car travels 2 times as fast as the bike. How many times faster is the car than you walking?"
        },
        {
          "type": "math",
          "tex": "2 \\times 4 = 8",
          "alt": "2 times 4 equals 8"
        },
        {
          "type": "text",
          "text": "You multiplied the speed-ups. That is the whole Chain Rule: when $y$ depends on $u$, and $u$ depends on $x$, the rates of change **multiply**."
        },
        {
          "type": "math",
          "tex": "\\frac{dy}{dx} = \\frac{dy}{du} \\cdot \\frac{du}{dx}"
        },
        {
          "type": "callout",
          "label": "Remember",
          "text": "Rates of change along a chain multiply."
        },
        {
          "type": "text",
          "text": "Does the speed idea help, or should I try something else?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "eli5": {
      "kind": "eli5",
      "label": "Like you're five",
      "blocks": [
        {
          "type": "text",
          "text": "Okay, no big words this time!"
        },
        {
          "type": "text",
          "text": "Picture two magic machines in a row. **Machine 1** makes things 3 times bigger. **Machine 2** makes things 2 times bigger."
        },
        {
          "type": "text",
          "text": "Drop a tiny grape into Machine 1. Out comes a grape 3 times bigger. Now drop that big grape into Machine 2. Out comes a grape that is 2 times bigger again."
        },
        {
          "type": "text",
          "text": "So how much bigger did your grape get, from start to finish? 3 × 2 = 6. Six times bigger!"
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "When one thing changes a second thing, and the second thing changes a third, you multiply how much each one changes it."
        },
        {
          "type": "text",
          "text": "That's the Chain Rule. When you're ready, the grown-up version is $\\frac{dy}{dx} = \\frac{dy}{du} \\cdot \\frac{du}{dx}$."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "recipe": {
      "kind": "recipe",
      "label": "Step-by-step recipe",
      "blocks": [
        {
          "type": "text",
          "text": "Here is the recipe you can follow every time."
        },
        {
          "type": "steps",
          "title": "The Chain Rule recipe",
          "items": [
            "**Find the inside.** Which part sits inside another function? Call it $u$.",
            "**Differentiate the outside** as if $u$ were a plain variable. Leave $u$ alone.",
            "**Differentiate the inside** with respect to $x$.",
            "**Multiply the two results.**",
            "**Put u back** so the answer is in terms of $x$."
          ]
        },
        {
          "type": "text",
          "text": "Want to see the recipe used on real numbers?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "symbols": {
      "kind": "symbols",
      "label": "Symbol decoder",
      "blocks": [
        {
          "type": "text",
          "text": "Let's decode the notation."
        },
        {
          "type": "steps",
          "title": "What the symbols mean",
          "items": [
            "$\\frac{dy}{dx}$ reads \"how fast $y$ changes when $x$ changes a tiny bit\". It is one idea (a rate), written like a fraction.",
            "$f'(x)$ is another way to write \"the derivative of $f$\".",
            "$g(x)$ is the **inner** function. $f(\\ldots)$ is the **outer** function that receives it.",
            "In $\\frac{dy}{du} \\cdot \\frac{du}{dx}$ the $du$ parts look like they cancel. That is a handy way to remember the rule."
          ]
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "idea": {
      "kind": "idea",
      "label": "Why it matters",
      "blocks": [
        {
          "type": "text",
          "text": "Real formulas are built in layers. Air temperature depends on altitude, and altitude depends on time during a climb."
        },
        {
          "type": "text",
          "text": "The Chain Rule lets you combine the two rates to find how fast the temperature changes with **time**, without re-deriving everything from scratch."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "It is how you find the rate of change of a layered process, one layer at a time."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "worked": {
      "kind": "worked",
      "label": "Worked example",
      "blocks": [
        {
          "type": "text",
          "text": "Let's differentiate this one together."
        },
        {
          "type": "math",
          "tex": "y = (5x - 4)^{2}"
        },
        {
          "type": "steps",
          "title": "Step by step",
          "items": [
            "**Spot the inside.** Let $u = 5x - 4$, so $y = u^{2}$.",
            "**Differentiate the outside.** $\\frac{dy}{du} = 2u$.",
            "**Differentiate the inside.** $\\frac{du}{dx} = 5$.",
            "**Multiply, then put u back.** $\\frac{dy}{dx} = 2u \\cdot 5 = 10(5x - 4)$."
          ]
        },
        {
          "type": "callout",
          "label": "Watch out",
          "text": "The derivative of the inside (5 here) is the piece people forget to multiply by."
        }
      ],
      "followUps": [
        {
          "label": "Another example",
          "prompt": "Show me another example"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    }
  },
  "integration": {
    "standard": {
      "kind": "standard",
      "label": "Standard explanation",
      "blocks": [
        {
          "type": "text",
          "text": "**Integration** is the reverse of differentiation. It adds up tiny pieces to rebuild a function from its rate of change, or to find the area under a curve."
        },
        {
          "type": "text",
          "text": "The most useful rule is the power rule:"
        },
        {
          "type": "math",
          "tex": "\\int x^{n}\\,dx = \\frac{x^{n+1}}{n+1} + C \\quad (n \\neq -1)",
          "alt": "The integral of x to the n, dx, equals x to the n plus 1 over n plus 1, plus C"
        },
        {
          "type": "text",
          "text": "In words: **add one to the power, then divide by the new power.** The $+C$ is there because constants vanish when you differentiate, so every antiderivative could have had one."
        },
        {
          "type": "text",
          "text": "Would you like a simple example or a step-by-step breakdown?"
        }
      ],
      "followUps": [
        {
          "label": "Show a simple example",
          "prompt": "Show me a simple example"
        },
        {
          "label": "Step-by-step breakdown",
          "prompt": "Give me a step-by-step breakdown"
        }
      ]
    },
    "angle": {
      "kind": "angle",
      "label": "A different angle: odometer",
      "blocks": [
        {
          "type": "text",
          "text": "No problem. Let's think about a car's speedometer and odometer."
        },
        {
          "type": "text",
          "text": "**Differentiating** the distance travelled gives you the speed. **Integrating** goes the other way: from the speed readings, you rebuild the distance by adding up speed × tiny slices of time."
        },
        {
          "type": "math",
          "tex": "\\text{distance} = \\int v(t)\\,dt"
        },
        {
          "type": "callout",
          "label": "Remember",
          "text": "Differentiation measures change. Integration accumulates it."
        },
        {
          "type": "text",
          "text": "Does that help, or should I try something else?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "eli5": {
      "kind": "eli5",
      "label": "Like you're five",
      "blocks": [
        {
          "type": "text",
          "text": "Okay, no big words this time!"
        },
        {
          "type": "text",
          "text": "Picture a bathtub with a tap. Sometimes the tap runs fast, sometimes slow."
        },
        {
          "type": "text",
          "text": "If you ask \"how fast is the water rising right now?\", that's **differentiating**. If you ask \"after all that running, how much water is in the tub?\", that's **integrating**. You add up every little splash."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "Integrating means adding up lots of tiny bits to get the total."
        },
        {
          "type": "text",
          "text": "That squiggly sign $\\int$ is just a long, stretched S, for \"sum\"."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "recipe": {
      "kind": "recipe",
      "label": "Step-by-step recipe",
      "blocks": [
        {
          "type": "text",
          "text": "Here is the recipe you can follow every time."
        },
        {
          "type": "steps",
          "title": "The integration recipe",
          "items": [
            "**Split** the expression into separate terms.",
            "For each term $ax^{n}$, **add one to the power**: it becomes $x^{n+1}$.",
            "**Divide by the new power**: $\\frac{a}{n+1}x^{n+1}$.",
            "**Add one +C** at the very end.",
            "**Check** by differentiating. You should get the original back."
          ]
        },
        {
          "type": "text",
          "text": "Want to see the recipe used on real numbers?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "symbols": {
      "kind": "symbols",
      "label": "Symbol decoder",
      "blocks": [
        {
          "type": "text",
          "text": "Let's decode the notation."
        },
        {
          "type": "steps",
          "title": "What the symbols mean",
          "items": [
            "$\\int$ is a stretched S for \"sum\". It says \"add up all the little pieces\".",
            "$dx$ says what the pieces are slices of: tiny steps along $x$.",
            "$C$ is the **constant of integration**, the unknown number that disappears when you differentiate.",
            "$x^{n+1}$ is the new power: the old power plus one."
          ]
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "idea": {
      "kind": "idea",
      "label": "Why it matters",
      "blocks": [
        {
          "type": "text",
          "text": "Whenever you know **how fast** something is changing and want the **total**, you integrate."
        },
        {
          "type": "text",
          "text": "Speed gives distance. Water flow gives volume. Power gives energy used."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "Integration turns a rate into a running total."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "worked": {
      "kind": "worked",
      "label": "Worked example",
      "blocks": [
        {
          "type": "text",
          "text": "Let's integrate this one together."
        },
        {
          "type": "math",
          "tex": "\\int (3x^{2} + 6x)\\,dx"
        },
        {
          "type": "steps",
          "title": "Step by step",
          "items": [
            "**Split it up.** Integrate each term on its own.",
            "**First term.** $\\int 3x^{2}\\,dx$: raise the power from 2 to 3, then divide by 3. That gives $x^{3}$.",
            "**Second term.** $\\int 6x\\,dx$: raise the power from 1 to 2, then divide by 2. That gives $3x^{2}$.",
            "**Add the constant.** $x^{3} + 3x^{2} + C$."
          ]
        },
        {
          "type": "callout",
          "label": "Check",
          "text": "Differentiate your answer. You should get back $3x^{2} + 6x$."
        }
      ],
      "followUps": [
        {
          "label": "Another example",
          "prompt": "Show me another example"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    }
  },
  "differential-equations": {
    "standard": {
      "kind": "standard",
      "label": "Standard explanation",
      "blocks": [
        {
          "type": "text",
          "text": "A **differential equation** links a function to its own derivative. Solving one means finding the function."
        },
        {
          "type": "text",
          "text": "The most famous one says a quantity grows at a rate proportional to its current size:"
        },
        {
          "type": "math",
          "tex": "\\frac{dy}{dx} = ky \\;\\Rightarrow\\; y = Ce^{kx}",
          "alt": "dy by dx equals k y, which implies y equals C e to the k x"
        },
        {
          "type": "text",
          "text": "In words: the bigger $y$ is, the faster it grows, so the solution is an exponential. The constant $C$ is fixed by the starting value, $y(0)$."
        },
        {
          "type": "text",
          "text": "Would you like a simple example or a step-by-step breakdown?"
        }
      ],
      "followUps": [
        {
          "label": "Show a simple example",
          "prompt": "Show me a simple example"
        },
        {
          "label": "Step-by-step breakdown",
          "prompt": "Give me a step-by-step breakdown"
        }
      ]
    },
    "angle": {
      "kind": "angle",
      "label": "A different angle: savings",
      "blocks": [
        {
          "type": "text",
          "text": "No problem. Let's think about a savings account that pays interest."
        },
        {
          "type": "text",
          "text": "The more money you have, the more interest you earn, and that interest then earns interest too. \"The growth rate is proportional to the amount\" is exactly $\\frac{dy}{dx} = ky$."
        },
        {
          "type": "callout",
          "label": "Where it shows up",
          "text": "Savings, populations, cooling coffee and radioactive decay all follow equations like this."
        },
        {
          "type": "text",
          "text": "The equation is the **rule**. Solving it gives you the amount at any time. Does that help, or should I try something else?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "eli5": {
      "kind": "eli5",
      "label": "Like you're five",
      "blocks": [
        {
          "type": "text",
          "text": "Okay, no big words this time!"
        },
        {
          "type": "text",
          "text": "Imagine a magic jar of jellybeans. Every minute the jar makes new jellybeans, and the more beans already inside, the more new ones appear. A few beans, a few new ones. Lots of beans, tons of new ones!"
        },
        {
          "type": "text",
          "text": "A **differential equation** is just the jar's rule: \"new beans depend on how many are already there\". **Solving** it means working out how many beans are in the jar at any time."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "The rule tells you how things change. Solving it tells you where they end up."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "recipe": {
      "kind": "recipe",
      "label": "Step-by-step recipe",
      "blocks": [
        {
          "type": "text",
          "text": "Here is the recipe for the most common kind, a separable equation."
        },
        {
          "type": "steps",
          "title": "The separable-equation recipe",
          "items": [
            "**Separate.** Get every $y$ on one side and every $x$ on the other.",
            "**Integrate both sides.** Add a single $+C$.",
            "**Solve for y.**",
            "**Use the starting value** to find the constant."
          ]
        },
        {
          "type": "text",
          "text": "Want to see the recipe used on real numbers?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "symbols": {
      "kind": "symbols",
      "label": "Symbol decoder",
      "blocks": [
        {
          "type": "text",
          "text": "Let's decode the notation."
        },
        {
          "type": "steps",
          "title": "What the symbols mean",
          "items": [
            "$\\frac{dy}{dx}$ is the rate of change of $y$ as $x$ changes.",
            "$y(0) = 5$ is the **initial condition**: the value of $y$ when $x = 0$.",
            "$e^{kx}$ is an exponential: it grows fast when $k$ is positive and shrinks when $k$ is negative.",
            "$C$ is a constant that the initial condition pins down."
          ]
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "idea": {
      "kind": "idea",
      "label": "Why it matters",
      "blocks": [
        {
          "type": "text",
          "text": "Whenever the **rate of change depends on the current amount**, you have a differential equation."
        },
        {
          "type": "text",
          "text": "Bank interest, population growth, a cooling cup of tea and radioactive decay all work this way."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "It describes how a system changes. Solving it predicts the future."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "worked": {
      "kind": "worked",
      "label": "Worked example",
      "blocks": [
        {
          "type": "text",
          "text": "Let's solve this one together."
        },
        {
          "type": "math",
          "tex": "\\frac{dy}{dx} = 4y, \\quad y(0) = 4"
        },
        {
          "type": "steps",
          "title": "Step by step",
          "items": [
            "**Separate the variables.** $\\frac{dy}{y} = 4\\,dx$.",
            "**Integrate both sides.** $\\ln|y| = 4x + C$.",
            "**Solve for y.** Exponentiate: $y = Be^{4x}$, where $B = e^{C}$ is just a new constant.",
            "**Use the starting value.** $y(0) = 4$ gives $B = 4$, so $y = 4e^{4x}$."
          ]
        },
        {
          "type": "callout",
          "label": "Check",
          "text": "Differentiate: $\\frac{dy}{dx} = 16e^{4x} = 4y$, which matches the equation."
        }
      ],
      "followUps": [
        {
          "label": "Another example",
          "prompt": "Show me another example"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    }
  },
  "matrices": {
    "standard": {
      "kind": "standard",
      "label": "Standard explanation",
      "blocks": [
        {
          "type": "text",
          "text": "A **matrix** is a rectangular grid of numbers. You can add them, scale them and multiply them."
        },
        {
          "type": "math",
          "tex": "A = \\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}"
        },
        {
          "type": "text",
          "text": "To multiply two matrices, each entry of the answer is a **row of the first** matched with a **column of the second**: multiply the pairs, then add."
        },
        {
          "type": "math",
          "tex": "(AB)_{ij} = \\sum_{k} A_{ik}\\, B_{kj}",
          "alt": "The i j entry of A B is the sum over k of A i k times B k j"
        },
        {
          "type": "text",
          "text": "The sizes have to fit: an $m \\times n$ matrix can multiply an $n \\times p$ matrix."
        },
        {
          "type": "text",
          "text": "Would you like a simple example or a step-by-step breakdown?"
        }
      ],
      "followUps": [
        {
          "label": "Show a simple example",
          "prompt": "Show me a simple example"
        },
        {
          "label": "Step-by-step breakdown",
          "prompt": "Give me a step-by-step breakdown"
        }
      ]
    },
    "angle": {
      "kind": "angle",
      "label": "A different angle: moving points",
      "blocks": [
        {
          "type": "text",
          "text": "No problem. Let's think of a matrix as a **machine that moves points**."
        },
        {
          "type": "text",
          "text": "Feed it a point and a new point comes out. This matrix turns the point $(1, 0)$ into $(0, 1)$, which is a quarter turn:"
        },
        {
          "type": "math",
          "tex": "\\begin{bmatrix} 0 & -1 \\\\ 1 & 0 \\end{bmatrix}\\begin{bmatrix} 1 \\\\ 0 \\end{bmatrix} = \\begin{bmatrix} 0 \\\\ 1 \\end{bmatrix}"
        },
        {
          "type": "text",
          "text": "Multiplying two matrices means doing one move **after** the other, which is why the order matters."
        },
        {
          "type": "callout",
          "label": "Remember",
          "text": "$AB$ means \"do $B$ first, then $A$\"."
        },
        {
          "type": "text",
          "text": "Does that help, or should I try something else?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "eli5": {
      "kind": "eli5",
      "label": "Like you're five",
      "blocks": [
        {
          "type": "text",
          "text": "Okay, no big words this time!"
        },
        {
          "type": "text",
          "text": "Imagine a smoothie shop with a recipe table. Each row is a smoothie, each column is a fruit, and each number says how many scoops go in."
        },
        {
          "type": "text",
          "text": "Today's orders: 2 strawberry smoothies and 3 banana smoothies. To find out how many scoops of **each fruit** you need, you multiply every smoothie's order by its recipe and add it all up. Doing that for the whole table at once is **matrix multiplication**."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "A matrix is a table of numbers. Multiplying matrices combines two tables into one answer."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "recipe": {
      "kind": "recipe",
      "label": "Step-by-step recipe",
      "blocks": [
        {
          "type": "text",
          "text": "Here is the recipe you can follow every time."
        },
        {
          "type": "steps",
          "title": "The matrix multiplication recipe",
          "items": [
            "**Check the sizes.** The first matrix's columns must equal the second matrix's rows.",
            "**Pick an entry** of the answer: row $i$, column $j$.",
            "**Walk across row i** of the first matrix and **down column j** of the second, multiplying pairs.",
            "**Add the products.** That sum is the entry.",
            "**Repeat** for every entry."
          ]
        },
        {
          "type": "text",
          "text": "Want to see the recipe used on real numbers?"
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    },
    "symbols": {
      "kind": "symbols",
      "label": "Symbol decoder",
      "blocks": [
        {
          "type": "text",
          "text": "Let's decode the notation."
        },
        {
          "type": "steps",
          "title": "What the symbols mean",
          "items": [
            "$A_{ij}$ is the entry in **row i, column j** of $A$.",
            "$AB$ means the matrix product. Order matters: $AB$ is usually not the same as $BA$.",
            "$\\sum_{k}$ means \"add up the terms for every value of $k$\".",
            "A $2 \\times 3$ matrix has 2 rows and 3 columns."
          ]
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "idea": {
      "kind": "idea",
      "label": "Why it matters",
      "blocks": [
        {
          "type": "text",
          "text": "Matrices bundle many numbers so you can handle them in one move."
        },
        {
          "type": "text",
          "text": "A game rotates a whole 3D shape by multiplying every point by one matrix. A shop uses one to turn orders into ingredient totals."
        },
        {
          "type": "callout",
          "label": "The big idea",
          "text": "A matrix packs a whole transformation or a whole table of relationships into one object."
        }
      ],
      "followUps": [
        {
          "label": "Try it with numbers",
          "prompt": "Show me with real numbers"
        },
        {
          "label": "Explain like I'm five",
          "prompt": "Explain like I'm five"
        }
      ]
    },
    "worked": {
      "kind": "worked",
      "label": "Worked example",
      "blocks": [
        {
          "type": "text",
          "text": "Let's multiply these two together."
        },
        {
          "type": "math",
          "tex": "AB = \\begin{bmatrix} 3 & 3 \\\\ 2 & 3 \\end{bmatrix}\\begin{bmatrix} 3 & 4 \\\\ 1 & 1 \\end{bmatrix}"
        },
        {
          "type": "steps",
          "title": "Step by step",
          "items": [
            "**Top-left.** Row 1 of $A$ with column 1 of $B$: $3 \\cdot 3 + 3 \\cdot 1 = 12$.",
            "**Top-right.** Row 1 of $A$ with column 2 of $B$: $3 \\cdot 4 + 3 \\cdot 1 = 15$.",
            "**Bottom-left.** Row 2 of $A$ with column 1 of $B$: $2 \\cdot 3 + 3 \\cdot 1 = 9$.",
            "**Bottom-right.** Row 2 of $A$ with column 2 of $B$: $2 \\cdot 4 + 3 \\cdot 1 = 11$."
          ]
        },
        {
          "type": "math",
          "tex": "AB = \\begin{bmatrix} 12 & 15 \\\\ 9 & 11 \\end{bmatrix}"
        }
      ],
      "followUps": [
        {
          "label": "Another example",
          "prompt": "Show me another example"
        },
        {
          "label": "Quiz me",
          "prompt": "Quiz me"
        }
      ]
    }
  }
};
