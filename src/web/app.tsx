import { useRoute } from "./hooks.js";
import { HomeScreen } from "./home-screen.js";
import { JobScreen } from "./job-screen.js";

export function App() {
  const jobId = /^\/jobs\/([0-9a-f-]{36})$/.exec(useRoute())?.[1];
  return (
    <>
      <header className="site-header">
        <a href="#/">Site to PDF</a>
      </header>
      <main>{jobId ? <JobScreen key={jobId} id={jobId} /> : <HomeScreen />}</main>
    </>
  );
}
