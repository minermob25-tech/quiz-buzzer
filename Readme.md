# ⚡ KBC & Feud AI Live

A real-time multiplayer trivia and buzzer game inspired by *Kaun Banega Crorepati* and *Family Feud*. Built with **Node.js**, **Express**, **Socket.io**, and **Gemini AI**, allowing a host to run live interactive quiz rooms where players vote on topics, race to buzz in, and tap answers directly from their phones.

---

## ✨ Features

* **Live Topic Voting Lobby:** The host broadcasts custom subjects/domains (e.g., *Bollywood, Cricket, Science & Tech, Mythology*) and players vote in real time on their phones. The majority-voted topic is automatically locked for the round.
* **Instant AI Question Generation:** Powered by `gemini-3.5-flash-lite` with background batch pre-fetching, generating multiple-choice questions and 4 options (A/B/C/D) tailored to the winning topic with zero wait time between rounds.
* **Millisecond Server-Side Buzzer Locking:** Acts as an impartial referee—the instant the fastest player taps their buzzer, all other players' buzzers lock immediately and reaction time is displayed to the hundredth of a second.
* **Interactive A/B/C/D Answering & Steals:** Only the fastest buzzer winner unlocks clickable A, B, C, and D buttons on their device. Correct answers award **+100 pts**; wrong answers deduct **-50 pts** and automatically reopen the buzzer so other players can steal the question.
* **Zero-Asset Audio & Haptics:** Uses the Web Audio API for synthesized buzzer/chime sound effects and mobile vibration feedback (`navigator.vibrate`) with no external audio files required.

---

## 🛠️ Tech Stack

* **Backend:** Node.js, Express, Socket.io
* **AI Integration:** Google GenAI SDK (`@google/genai`)
* **Frontend:** Vanilla HTML5, CSS3 (Glassmorphism UI), JavaScript, Web Audio API
* **Deployment:** Render / GitHub

---

## 🚀 Local Setup & Installation
npm install
GEMINI_API_KEY=your_gemini_api_key_here
PORT=3000
node server.js
### 1. Clone the repository
```bash
git clone [https://github.com/minermob25-tech/quiz-buzzer.git](https://github.com/minermob25-tech/quiz-buzzer.git)
cd quiz-buzzer