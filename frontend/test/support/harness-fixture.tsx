import * as React from "react";

/** Synthetic component used only to prove that TSX loading, DOM events and cleanup work. */
export default function HarnessFixture() {
  const [submitted, setSubmitted]: [boolean, React.Dispatch<React.SetStateAction<boolean>>] =
    React.useState<boolean>(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
      }}
    >
      <label htmlFor="harness-name">Name</label>
      <input id="harness-name" required />
      <button type="submit">Submit harness</button>
      {submitted && <p role="status">Harness submitted</p>}
    </form>
  );
}
