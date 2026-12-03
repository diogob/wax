import { render } from "preact";
import { App } from "./app.tsx";
import * as supabase from "./supabase.ts";

const api = await supabase.api();
render(<App api={api} />, document.getElementById("app")!);
