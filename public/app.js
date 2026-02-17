const chat = document.getElementById("chat");
const form = document.getElementById("chat-form");
const messageInput = document.getElementById("message");
const starterQuestions = [
  "Quick overview of the LISA Training Platform",
  "How to enrol and access my first course",
  "I am new to SAM and ITAM. What would be a good place to start?"
];

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
}

function addStarterQuestions() {
  const wrapper = document.createElement("div");
  wrapper.className = "msg bot";

  const intro = document.createElement("p");
  intro.textContent = "Hello. Please choose one option to get started:";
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
  messageInput.value = "";

  const button = form.querySelector("button");
  button.disabled = true;

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Request failed");
    }

    addMessage("bot", payload.answer);
  } catch (error) {
    addMessage(
      "bot",
      `${error.message}. You can also contact chris@lisa.training or support@lisa.training.`
    );
  } finally {
    button.disabled = false;
    messageInput.focus();
  }
});
