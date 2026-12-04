import { z } from "zod";
import { idParam } from "./common.ts";

export const attachmentParam = z.object({ attachment_id: idParam() });
