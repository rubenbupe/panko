import { IconAlertTriangle, IconCheck, IconInfoCircle, IconLoader2, IconX } from "@tabler/icons-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * shadcn/ui's Toaster (sonner) as notices: a white card at the
 * bottom centre with a green check (success) or an amber mark (error).
 *   <Toaster />  …  toast.success("Got it!")
 */
function Toaster(props: ToasterProps) {
	return (
		<Sonner
			position="bottom-center"
			closeButton
			icons={{
				success: <IconCheck className="size-4" stroke={3} />,
				error: <IconAlertTriangle className="size-4" stroke={2.5} />,
				info: <IconInfoCircle className="size-4" />,
				loading: <IconLoader2 className="size-4 animate-spin" />,
				close: <IconX className="size-4" />,
			}}
			toastOptions={{
				unstyled: true,
				classNames: {
					toast: "toast",
					success: "toast-success",
					error: "toast-error",
					icon: "toast-icon",
					// sonner wraps the title in a content box: it takes the row, so the close
					// button stays at the end however short the text
					content: "toast-content",
					title: "toast-text",
					closeButton: "toast-close order-last",
				},
			}}
			{...props}
		/>
	);
}

export { Toaster };
