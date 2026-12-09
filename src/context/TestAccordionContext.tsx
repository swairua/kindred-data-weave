import { createContext, useContext, ReactNode, useState } from "react";

interface TestAccordionContextType {
  /** undefined only from the no-provider fallback: every section is open. */
  openTestKey: string | null | undefined;
  setOpenTestKey: (key: string | null) => void;
}

export const TestAccordionContext = createContext<TestAccordionContextType | undefined>(undefined);

export const TestAccordionProvider = ({
  children,
  initialOpenTestKey = "compressive",
}: {
  children: ReactNode;
  initialOpenTestKey?: string | null;
}) => {
  const [openTestKey, setOpenTestKey] = useState<string | null>(initialOpenTestKey);

  return (
    <TestAccordionContext.Provider value={{ openTestKey, setOpenTestKey }}>
      {children}
    </TestAccordionContext.Provider>
  );
};

// Never throws: without a provider, openTestKey is undefined so standalone
// renders (tests, embedded views) treat every section as open. Test files that
// mock this module and only stub `useTestAccordion` are unaffected.
export const useTestAccordion = (): TestAccordionContextType =>
  useContext(TestAccordionContext) ?? { openTestKey: undefined, setOpenTestKey: () => {} };
