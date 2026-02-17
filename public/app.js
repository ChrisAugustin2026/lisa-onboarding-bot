const chat = document.getElementById("chat");
const form = document.getElementById("chat-form");
const messageInput = document.getElementById("message");

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
}

addMessage(
  "bot",
  "Hello. For most new users, start with: Catalogue -> On Demand -> Best Practices -> PITAM Foundations -> Click Enrol. Ask me anything about onboarding, ITAM, or SAM."
);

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
