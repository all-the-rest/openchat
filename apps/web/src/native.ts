import { bootNative } from "./rune/boot"
import "./styles.css"

const root = document.getElementById("root")
if (!root) throw new Error("Missing #root element")
void bootNative(root)
