import React from "react";
import ReactMarkdown, {MarkdownToJSX} from "markdown-to-jsx";
import {Link, styled, Typography} from "@mui/material";

const SpacedListItem = styled("li")(({ theme }) => ({
	marginTop: theme.spacing(1),
}));

const options: MarkdownToJSX.Options = {
	disableParsingRawHTML: true,
	overrides: {
		h1: {
			component: Typography,
			props: {
				gutterBottom: true,
				variant: "h5",
			},
		},
		h2: { component: Typography, props: { gutterBottom: true, variant: "h6" } },
		h3: { component: Typography, props: { gutterBottom: true, variant: "subtitle1" } },
		h4: {
			component: Typography,
			props: { gutterBottom: true, variant: "caption", sx: {marginBottom: 2} },
		},
		span: { component: Typography },
		p: { component: Typography, props: { sx: {marginBottom: 2} } },
		a: { component: Link, props: { target: "_blank", rel: "noopener noreferrer"} },
		li: { component: SpacedListItem },
	},
};

export default function Markdown(props: {markdown: string}) {
	return <ReactMarkdown options={options}>{props.markdown}</ReactMarkdown>;
}