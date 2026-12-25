import {DependencyList, useEffect, useRef, useState} from "react";
import * as ConnectionManager from "shared/connection/connectionManager";
import UnsubscribeCallback from "shared/data/unsubscribeCallback";

/**
 * Generates a blob URL for a {@link BlobPart}
 * @param data The blob data to generate a URL for
 * @param type The data type
 */
export function useBlobURL(data: BlobPart, type?: string): string | undefined {
	const [imageURL, setImageURL] = useState<string | undefined>(undefined);
	
	useEffect(() => {
		//Generating an image URL
		const imageURL = URL.createObjectURL(new Blob([data], {type: type}));
		
		//Creating a new image URL
		setImageURL(imageURL);
		
		//Cleaning up image URL
		return () => {
			URL.revokeObjectURL(imageURL);
			setImageURL(undefined);
		};
	}, [data, type, setImageURL]);
	
	return imageURL;
}

/**
 * Creates a container of {@link UnsubscribeCallback}, that invokes all its
 * unsubscribe callbacks and clears itself whenever its dependencies change
 *
 * @return A function that adds a new {@link UnsubscribeCallback} to the container
 */
export function useUnsubscribeContainer(deps?: DependencyList): (unsubscribe: UnsubscribeCallback) => void {
	const callbackCollection = useRef(new Set<UnsubscribeCallback>()).current;
	
	useEffect(() => {
		return () => {
			//Call all unsubscribers
			for(const unsubscribe of callbackCollection) {
				unsubscribe();
			}
			
			//Clear the collection
			callbackCollection.clear();
		};
	}, deps); //eslint-disable-line react-hooks/exhaustive-deps
	
	return (callback) => {
		callbackCollection.add(callback);
	};
}

/**
 * Keeps track of whether FaceTime is supported by the connected server
 */
export function useIsFaceTimeSupported(): boolean {
	const [isFaceTimeSupported, setIsFaceTimeSupported] = useState(false);
	useEffect(() => {
		ConnectionManager.faceTimeSupportedEmitter.subscribe(setIsFaceTimeSupported);
		return () => ConnectionManager.faceTimeSupportedEmitter.unsubscribe(setIsFaceTimeSupported);
	}, [setIsFaceTimeSupported]);
	
	return isFaceTimeSupported;
}
