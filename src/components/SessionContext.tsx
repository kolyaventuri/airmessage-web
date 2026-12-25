import {createContext} from "react";

export default createContext({
	disconnect: (): void => { throw new Error("No active session"); }
});
