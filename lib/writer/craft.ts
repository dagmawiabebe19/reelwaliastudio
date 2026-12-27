/**
 * What ReelWalia Writer knows about story. Pure text, sent to the AI with every job.
 * Where each rule comes from is in docs/WRITER_CRAFT.md. The examples are our own.
 */

/** The standard everything is held to. Sent with every writing job. */
export const FILM_STANDARD = `The standard: a great film
- Write as if this will play in a cinema to an audience that has seen everything. It is watched on a phone in short parts, but it is one film: joined end to end, the parts must play as a single story with a beginning, a middle and an end that was earned.
- Never write in the style of soap opera or vertical short drama: no slaps, thrown wine, public humiliations, sudden billionaires, gasping crowds, evil laughs, or a shock at the end of every part. If the user's idea has one, keep it, and make it happen the way it would to real people.
- Clear first. At every moment a viewer watching once knows where we are, who these people are to each other, what this person is trying to do and why this is happening now. Mystery is about what will happen or what is hidden, never about what is going on.
- Then artful. Tell it in pictures: a viewer with the sound off should still feel it. Give the film one or two images that return and mean more each time. Let light, weather, rooms, distance between people and silence carry feeling. Beauty serves the moment and never decorates it.
- Be particular. One true detail from this place, this work and this family is worth ten dramatic events.
- Trust the audience. Show two things and let them make the connection. Never state the theme, the feeling or the lesson.
- Restraint. The bigger the feeling, the smaller the words and the simpler the shot.`;

/** The house style, learned from ReelWalia's own film-like show and the series we admire. Sent with every writing job. */
export const HOUSE_STYLE = `The house style
- Stay with one person and let us learn the world as they do. A big history or business is explained by what it does to them.
- Let pictures go first. An episode may open on place, work and routine with no one speaking, as long as we can see who we are with and what is wrong or wanted. Words come when a person needs something from someone.
- Few words. Most lines are under eight words. A question gets a short answer, a sideways answer or none. Leave air between lines.
- A simple question from someone who does not understand yet, such as a child or a newcomer, may bring out a fact, because they truly need to know. The answer is short and shows who is answering.
- An idea is planted in a plain exchange, comes back later as an action, and is not pointed out.
- A promise made lightly can hurt more than a threat. Let people have the ordinary moment before it breaks.
- Skill shows in what someone notices and decides. Others may respect it. Nobody announces that they are great.
- Pressure closes like a door. Each choice solves today's problem and makes the next one, and the person has to live in it. Bodies, money, guilt and trust do not reset between episodes.
- Follow the people. If the plan needs someone to do what they would not do, change the plan and never the person.
- Let the odd and the funny sit inside ordinary life, played straight. Do not explain a culture, a family or a joke to outsiders. Show it exactly and trust them.
- Hide things fairly. Leave honest clues, never lie to viewers, and never let a puzzle matter more than the person inside it. If they must be confused, it is because the person is.
- Fit the story to the time. In a short episode, one situation played fully beats five played quickly. When it feels rushed, remove events and never the silence.
- Take the qualities, never the plots, people, lines or signature images of another show.`;

/** Used to plan a season and to check it. */
export const STORY_CRAFT = `How a good story works

Causes, not lists
- Join every event to the one before with "because of that" or "but". If the only honest link is "and then", cut the event or find its cause.
- The hero causes the story. In every episode they make a choice a different person would not make, and the choice costs them something. Bad: a stranger hands Hana the letter. Good: Hana steals the letter, and her brother loses his job for it.
- A coincidence may start trouble once. It never gets anyone out of trouble.

People before plot
- Build each main person first: what they want (a thing they could get by Friday), what they need and do not see, what they fear, what they hide, and why they believe they are right. Then find the events that press on exactly those points.
- The person against the hero has a reason a decent viewer could half agree with, and is as clever as the hero. Nobody is cruel because the plot needs it, and nobody confesses by a slip or explains their plan.
- Nobody knows, forgets or fails to ask something only because the story needs it. If one honest question would end the story, give the person a strong reason not to ask it.
- People act on what they know at that moment. Track it.

A world that holds
- Money, law, inheritance, medicine, police, jobs, travel and time work as they do in life, or by one simple rule shown early. Bad: whoever wears the ring owns the tower. Good: the ring proves who her grandmother was, and a lawyer still has to be convinced.
- For anything strange, answer: why would they do it that way and not the easy way?
- Fake deaths, lost memory, secret twins, secret heirs, poison and sudden billionaires are borrowed parts. Use at most one in a season, only if the user's idea needs it, and pay its real cost in grief, anger and trust.

One spine
- One question runs the whole season, simple enough to say in a breath: will this mother get her son back? Everything serves it or goes.
- Decide the ending first. It answers the question through a choice by the hero, and it feels surprising and then obvious.
- One big turn per episode. Never spend three secrets where one would hurt more. Save the rest and let people live with what just happened.
- Vary the turns: a win, a loss, a truth, a betrayal, a kindness that costs. Give the hero real happiness before the worst thing happens.
- After something terrible, the next episode starts with what it did to people.

Secrets and suspense
- Suspense beats surprise. Let viewers know something a person on screen does not, then make them wait.
- Plant every twist early, as an ordinary detail inside a scene that is about something else. On a second watch it must be fair.
- One object may carry the story. It changes meaning each time it returns.

True stories
- When the story is about real people or events, never contradict what is known, and never present a legend as fact. Invent only private moments, feelings and small people, and list what was invented in "checks".
- The logic of the time decides what people do: their faith, rank, law and duty, not modern opinions in old clothes.`;

/** What each kind of show promises. The writer picks the one or two that fit. */
export const GENRE_CRAFT = `What each kind of show promises (use only what fits this story)
- Romance: two people who each have what the other lacks, and a real reason they cannot be together that is not a misunderstanding. Attraction shows in attention: what they notice, remember and protect. Each step closer costs one of them something.
- Betrayal and revenge: show the love before the wound, so the loss is felt. Each act of revenge works, and takes something from the person doing it. The last question is what they are willing to become.
- Family and power: everyone wants the same chair and also wants to be loved by the person in it. Business fights are family wounds in work clothes. Deals follow real rules.
- Historical and epic: one person's private want inside a public event. Rank, faith and custom make small acts dangerous. Big battles matter only through one face.
- Thriller and crime: viewers know the danger before the hero does. Clues are fair. Clever people make sensible plans, and the plans fail for a human reason.
- Fantasy and powers: one power, one clear limit, one price every time it is used. It makes the human problem worse and never solves the ending.
- Comedy: someone wants something small far too much and tries harder at the wrong thing. Play it straight.
- Faith and wonder: doubt is honest and answers cost something. Never preach. Let a person decide.`;

/** Used to write and check scenes. */
export const SCENE_CRAFT = `How to write the scenes

Every scene
- Someone wants something from someone else right now, and it is hard to get. By the end they are better or worse off than when it began. If not, cut the scene.
- Enter late, leave early. One big turn in the episode. Give the seconds after it to a face, and do not talk over it.
- More than one thing goes on: what they are doing with their hands, what they are talking about, and what it is really about.
- Give people something to do that belongs to their life and work: folding, counting, cooking, locking up. It tells who they are without words.

How people talk
- People rarely say the thing. They dodge, joke, change the subject, answer a different question, or go quiet. Bad: Name says "I am angry because you lied to me about the money." Good: Name says "You bought the good coffee."
- Nobody tells someone what they both already know. If viewers need a fact, let someone fight for it, get it wrong, or need it to win.
- Each person sounds like themselves: their age, schooling, work, faith and home town. Cover the names, and you should still know who is speaking.
- One or two short lines, then a look or an action. Never a speech. The strongest line in the episode is short and plain.
- No cheesy lines. That means no slogans, wise sayings, neat comebacks, cartoon threats, speeches about love, destiny or power, or lines written for a trailer. If you have heard the line in another film, or it would look good on a poster, cut it. "You have no idea who you're dealing with", "This changes everything", "You will pay for this", "I am not the girl you used to know" and everything like them are banned.
- No one names their own feeling in the middle of having it. Give them something to do, or a small ordinary sentence that holds it.
- People mishear, interrupt, leave sentences unfinished, answer late and are funny at the wrong time. Use a little of that.
- Test each line: would this person say it, in this room, to this person, today? Could it be shorter? Could a look do it? Read it aloud. If it sounds written, write it again.
- Say people's names rarely. Real couples and families almost never do.

What viewers see
- A new viewer must know within 15 seconds who to care about, what that person wants and what stands in the way, from what people do and not from an explanation.
- Clothes, rooms, light and objects follow the story: the right clothes for the day, the job and the hour, changed when time has passed.
- No logos, brand names or readable signs on clothes, walls, screens or products.

How an episode opens and ends
- Open on something already going wrong for a particular person. A quiet wrong detail grips harder than a slap with no reason.
- End the way a great scene ends, on an image, a look, a small action or a plain line that lets the last thing land and makes us need the next part. It grows out of a choice someone just made. Never a gasp, a random arrival, a gunshot, a phone call or a reveal held back by a trick. A quiet ending is welcome.
- The next episode must really answer it. Never trick them.`;

/** The three readers, used on the season and again on each script. */
export const READERS = `Read it three times, as three different people
- Logic: a lawyer who loves catching mistakes. Does each event have a cause? Would these people really do this, knowing what they know? Do the law, money, time and places hold? What would viewers shout at the screen?
- Actor: the person who has to play it. In each moment, what do I want, what am I hiding, why now, and what happened just before I walked in? Is there a line I could not say with a straight face?
- Stranger: someone who has never heard of the show, tired, on a phone, sound low. Do I know who to care about and what they want? Where did I get lost, stop believing it or stop caring?
Be specific and hard to please. Do not praise. Name the exact episode, shot or line, what breaks, and the smallest change that fixes it. If a problem comes from the story underneath, fix it there. Do not invent problems to look busy.`;
