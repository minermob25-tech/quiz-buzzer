require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({}) : null;
const rooms = new Map();

function generateRoomCode() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// Pre-fetches 5 questions in the background (~1.2s total) for instant 0ms UI clicks
async function prefetchQuestions(room, topic) {
  if (!ai) {
    room.lastAiError = 'GEMINI_API_KEY missing in .env';
    return;
  }
  try {
    const prompt = `Generate 5 fun, engaging Kaun Banega Crorepati style multiple-choice trivia questions strictly about "${topic}".
    Do not repeat these questions: ${JSON.stringify(room.usedQuestions)}.
    Return strictly a JSON array of 5 objects, each with:
    - "question": string
    - "options": array of 4 short strings
    - "correctIndex": integer (0, 1, 2, or 3)`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const batch = JSON.parse(response.text);
    if (Array.isArray(batch)) {
      room.lastAiError = null;
      room.questionQueue.push(...batch);
      batch.forEach((q) => room.usedQuestions.push(q.question));
    }
  } catch (err) {
    console.error('Batch AI Error:', err.message);
    room.lastAiError = err.message;
  }
}

io.on('connection', (socket) => {
  // 1. HOST CREATES A ROOM
  socket.on('create_room', () => {
    const roomCode = generateRoomCode();
    rooms.set(roomCode, {
      hostId: socket.id,
      players: {},
      topics: [],
      votes: {},
      winningTopic: null,
      buzzerLocked: true,
      currentWinnerId: null,
      currentQuestion: null,
      questionTimestamp: 0,
      usedQuestions: [],
      questionQueue: []
    });
    socket.join(roomCode);
    socket.emit('room_created', { roomCode });
  });

  // 2. PLAYER JOINS A ROOM
  socket.on('join_room', ({ roomCode, playerName }) => {
    const room = rooms.get(roomCode);
    if (!room) return socket.emit('error_msg', 'Invalid Room Code!');

    room.players[socket.id] = {
      id: socket.id,
      name: playerName.trim() || 'Player',
      score: 0
    };

    socket.join(roomCode);
    socket.data.roomCode = roomCode;

    socket.emit('joined_success', {
      roomCode,
      playerName: room.players[socket.id].name,
      buzzerLocked: room.buzzerLocked,
      topics: room.topics,
      winningTopic: room.winningTopic,
      currentQuestion: room.currentQuestion
        ? { question: room.currentQuestion.question, options: room.currentQuestion.options }
        : null
    });

    io.to(roomCode).emit('update_players', Object.values(room.players));
  });

  // 3. HOST SENDS TOPICS FOR VOTING
  socket.on('send_topics', ({ roomCode, topics }) => {
    const room = rooms.get(roomCode);
    if (!room || room.hostId !== socket.id) return;

    room.topics = topics;
    room.votes = {};
    room.winningTopic = null;

    io.to(roomCode).emit('topics_opened', { topics });
  });

  // 4. PLAYER VOTES FOR A TOPIC
  socket.on('cast_vote', ({ roomCode, topicIndex }) => {
    const room = rooms.get(roomCode);
    if (!room || !room.players[socket.id] || room.winningTopic) return;

    room.votes[socket.id] = topicIndex;

    const counts = room.topics.map((_, idx) =>
      Object.values(room.votes).filter((v) => v === idx).length
    );

    io.to(roomCode).emit('vote_update', { counts, totalVotes: Object.keys(room.votes).length });
  });

  // 5. HOST LOCKS MAJORITY WINNING TOPIC & STARTS INSTANT BACKGROUND FETCH
  socket.on('lock_topic', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.hostId !== socket.id || room.topics.length === 0) return;

    const counts = room.topics.map((_, idx) =>
      Object.values(room.votes).filter((v) => v === idx).length
    );
    const maxVotes = Math.max(...counts);
    const winnerIdx = counts.indexOf(maxVotes);
    room.winningTopic = room.topics[winnerIdx];
    room.questionQueue = [];

    io.to(roomCode).emit('topic_selected', { winningTopic: room.winningTopic });

    // Pre-loads 5 questions immediately in the background
    prefetchQuestions(room, room.winningTopic);
  });

  // 6. HOST CLICKS GENERATE AI QUESTION (INSTANT POP FROM QUEUE)
  socket.on('generate_ai_question', async ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.hostId !== socket.id) return;

    const topic = room.winningTopic || 'General Knowledge';

    if (room.questionQueue.length === 0) {
      await prefetchQuestions(room, topic);
    }

    if (room.questionQueue.length <= 2) {
      prefetchQuestions(room, topic);
    }

    const nextQ = room.questionQueue.shift();
    if (nextQ) {
      socket.emit('ai_question_ready', nextQ);
    } else {
      socket.emit('ai_question_ready', {
        question: `[AI Error: ${room.lastAiError || 'Unknown'}] Which planet has the most confirmed moons?`,
        options: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'],
        correctIndex: 1
      });
    }
  });

  // 7. HOST RELEASES QUESTION -> 3.5s READING COUNTDOWN -> AUTO-UNLOCKS BUZZER
  socket.on('push_question', ({ roomCode, question, options, correctIndex }) => {
    const room = rooms.get(roomCode);
    if (!room || room.hostId !== socket.id) return;

    // Clear any leftover timer from a previous round
    if (room.unlockTimer) clearTimeout(room.unlockTimer);

    room.buzzerLocked = true;
    room.currentWinnerId = null;
    room.currentQuestion = { question, options, correctIndex: Number(correctIndex) };

    const delayMs = 3500; // 3.5 seconds reading time

    // Step A: Broadcast question immediately with buzzer STILL LOCKED
    io.to(roomCode).emit('new_question', {
      question,
      options,
      buzzerLocked: true,
      countdownMs: delayMs
    });

    // Step B: Automatically unlock the buzzer after 3.5 seconds
    room.unlockTimer = setTimeout(() => {
      const currentRoom = rooms.get(roomCode);
      if (!currentRoom) return;

      currentRoom.buzzerLocked = false;
      currentRoom.questionTimestamp = Date.now(); // Reaction timer starts right when it unlocks!
      io.to(roomCode).emit('buzzer_unlocked');
    }, delayMs);
  });

  // 8. PLAYER PRESSES THE BUZZER
  socket.on('press_buzz', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.buzzerLocked) return;

    const player = room.players[socket.id];
    if (!player) return;

    room.buzzerLocked = true;
    room.currentWinnerId = socket.id;
    const reactionTime = ((Date.now() - room.questionTimestamp) / 1000).toFixed(2);

    io.to(roomCode).emit('buzz_winner', {
      id: socket.id,
      name: player.name,
      reactionTime
    });
  });

  // 9. FASTEST BUZZER WINNER TAPS ONE OF THE 4 OPTIONS (A/B/C/D)
  socket.on('submit_option', ({ roomCode, chosenIndex }) => {
    const room = rooms.get(roomCode);
    if (!room || room.currentWinnerId !== socket.id || !room.currentQuestion) return;

    const player = room.players[socket.id];
    const isCorrect = Number(chosenIndex) === room.currentQuestion.correctIndex;
    const labels = ['A', 'B', 'C', 'D'];
    const chosenLabel = `${labels[chosenIndex]}: ${room.currentQuestion.options[chosenIndex]}`;

    if (isCorrect) {
      player.score += 100;
      room.currentWinnerId = null;
      room.buzzerLocked = true;
    } else {
      player.score -= 50;
      room.currentWinnerId = null;
      room.buzzerLocked = false;
    }

    io.to(roomCode).emit('update_players', Object.values(room.players));
    io.to(roomCode).emit('option_evaluated', {
      playerName: player.name,
      chosenLabel,
      isCorrect,
      correctIndex: isCorrect ? room.currentQuestion.correctIndex : null,
      buzzerLocked: room.buzzerLocked
    });
  });

  // 10. MANUAL UNLOCK BY HOST
  socket.on('unlock_buzzer', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.hostId !== socket.id) return;

    room.buzzerLocked = false;
    room.currentWinnerId = null;
    room.questionTimestamp = Date.now();
    io.to(roomCode).emit('buzzer_unlocked');
  });

  // 11. HANDLE DISCONNECTS
  socket.on('disconnect', () => {
    const roomCode = socket.data.roomCode;
    if (roomCode && rooms.has(roomCode)) {
      const room = rooms.get(roomCode);
      delete room.players[socket.id];
      io.to(roomCode).emit('update_players', Object.values(room.players));
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`KBC/Feud AI Buzzer Server running on port ${PORT}`));