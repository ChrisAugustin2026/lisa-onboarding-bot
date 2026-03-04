const chat = document.getElementById("chat");
const form = document.getElementById("chat-form");
const messageInput = document.getElementById("message");

const starterQuestions = [
  "Give me a quick platform overview",
  "Guide me to enrol on my first course",
  "I am new to ITAM and SAM. Where should I start?"
];

const history = [];

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
}

function pushHistory(role, content) {
  history.push({ role, content });
}

function addStarterQuestions() {
  const wrapper = document.createElement("div");
  wrapper.className = "msg bot";

  const intro = document.createElement("p");
  intro.textContent = "Hi, I can walk you through LISA one step at a time. Pick a starting point:";
  wrapper.appendChild(intro);

  const actions = document.createElement("div");
  actions.className = "starter-actions";

  starterQuestions.forEach((question) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "starter-btn";
    button.textContent = question;
    button.addEventListener("click", () => {
      messageInput.value = question;
      form.requestSubmit();
    });
    actions.appendChild(button);
  });

  wrapper.appendChild(actions);
  chat.appendChild(wrapper);
  chat.scrollTop = chat.scrollHeight;
}

addStarterQuestions();

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const message = messageInput.value.trim();
  if (!message) return;

  addMessage("user", message);
  pushHistory("user", message);
  messageInput.value = "";

  const button = form.querySelector("button");
  button.disabled = true;

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, history: history.slice(-12) })
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Request failed");
    }

    addMessage("bot", payload.answer);
    pushHistory("assistant", payload.answer);
  } catch (error) {
    const fallback = `${error.message}. You can also contact chris@lisa.training or support@lisa.training.`;
    addMessage("bot", fallback);
    pushHistory("assistant", fallback);
  } finally {
    button.disabled = false;
    messageInput.focus();
  }
});
