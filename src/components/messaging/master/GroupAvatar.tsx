import {Avatar, Box} from "@mui/material";
import {colorFromAddress} from "shared/util/avatarUtils";
import styles from "./GroupAvatar.module.css";

const positions = [
	[],
	[],
	[styles.avatar2first, styles.avatar2second],
	[styles.avatar3first, styles.avatar3second, styles.avatar3third],
	[styles.avatar4first, styles.avatar4second, styles.avatar4third, styles.avatar4fourth]
];

export default function GroupAvatar({members}: {members: string[]}) {
	const visible = members.slice(0, 4);
	return (
		<Box className={styles.avatarContainer} aria-hidden="true">
			{!visible.length && <Avatar />}
			{visible.map((address, index) => (
				<Avatar
					key={address}
					className={positions[visible.length][index]}
					sx={{bgcolor: colorFromAddress(address)}} />
			))}
		</Box>
	);
}
