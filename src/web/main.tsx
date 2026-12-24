import { createRoot } from "react-dom/client";

function App() {
  return (
    <main>
      <h1>Site to PDF</h1>
      <p>The interface is not built yet. It arrives in milestone 4.</p>
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
